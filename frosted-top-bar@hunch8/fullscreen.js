// Frosted Top Bar: what happens to the top bar when an app goes fullscreen.
//
// GNOME normally hides the top bar while a window is fullscreen on its
// screen. Modes (setting "fullscreen-mode"):
//   squeeze  The bar stays, and fullscreen windows on the bar's screen are
//            drawn a little shorter so they start just below the bar.
//            Nothing is hidden under the bar. (Mutter always gives a
//            fullscreen window the whole screen, so the window is scaled
//            down on the y axis rather than resized; clicks still land in
//            the right place because GNOME maps them through the scaling.)
//   reveal   Like a Mac: the bar hides, and slides down over the app when
//            the pointer is pushed against the top edge of the screen. It
//            slides away again once the pointer leaves it (and no menu of
//            the bar is open).
//   overlay  The bar stays on top of the fullscreen window.
//   hide     GNOME's normal behaviour: the bar hides.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PressureBarrier} from 'resource:///org/gnome/shell/ui/layout.js';

const RESYNC_DELAY_MS = 350; // after GNOME's own fullscreen animation
// Reveal: how hard to push against the top edge (pixels within the time),
// the slide, and how long the pointer must be away before the bar goes.
const REVEAL_PRESSURE = 80;
const REVEAL_PRESSURE_TIMEOUT_MS = 1000;
const REVEAL_SLIDE_MS = 200;
const REVEAL_CHECK_MS = 120;
const REVEAL_HIDE_AFTER_MS = 450;

/** A pointer barrier; GNOME 46+ wants the backend, GNOME 45 the display. */
function makeBarrier(params) {
    try {
        return new Meta.Barrier({backend: global.backend, ...params});
    } catch (_e) {
        return new Meta.Barrier({display: global.display, ...params});
    }
}

function setUnredirect(allowed) {
    // Fullscreen apps can skip the desktop's drawing entirely ("unredirect"),
    // which would hide the bar slid over them. GNOME 48+ / older.
    try {
        if (global.compositor?.disable_unredirect) {
            if (allowed)
                global.compositor.enable_unredirect();
            else
                global.compositor.disable_unredirect();
        } else if (allowed) {
            Meta.enable_unredirect_for_display(global.display);
        } else {
            Meta.disable_unredirect_for_display(global.display);
        }
    } catch (e) {
        console.log(`[Frosted Top Bar] Could not change unredirect: ${e}`);
    }
}

export class FullscreenKeeper {
    constructor(settings) {
        this._settings = settings;
        this._squeezed = new Map(); // window actor -> its "destroy" handler id
        this._signals = [];
        this._laterId = 0;
        this._timeoutId = 0;
        this._trackData = null;
        this._origTrackFullscreen = true;
        // Reveal mode
        this._pressure = null;
        this._barrier = null;
        this._barrierRect = null;
        this._revealed = false;
        this._revealCheckId = 0;
        this._awaySince = 0;
        this._unredirectOff = false;
    }

    enable() {
        const queue = () => this._queueSync();
        const display = global.display;
        this._signals = [
            [this._settings, this._settings.connect('changed::fullscreen-mode', queue)],
            [display, display.connect('in-fullscreen-changed', queue)],
            [display, display.connect('window-created', queue)],
            [display, display.connect('restacked', queue)],
            [global.window_manager, global.window_manager.connect('size-changed', queue)],
            [Main.layoutManager, Main.layoutManager.connect('monitors-changed', queue)],
            [Main.layoutManager.panelBox, Main.layoutManager.panelBox.connect('notify::height', queue)],
        ];
        this._sync();
    }

    disable() {
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        if (this._laterId) {
            global.compositor.get_laters().remove(this._laterId);
            this._laterId = 0;
        }
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        for (const actor of [...this._squeezed.keys()])
            this._unsqueeze(actor);
        this._hideRevealed(false);
        this._removeBarrier();
        this._setKeepBar(false);
    }

    _queueSync() {
        if (!this._laterId) {
            this._laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
                this._laterId = 0;
                this._sync();
                return GLib.SOURCE_REMOVE;
            });
        }
        // GNOME animates the switch to and from fullscreen and resets the
        // window's scale when that ends, so check again a moment later.
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RESYNC_DELAY_MS, () => {
            this._timeoutId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Stop (or go back to) GNOME hiding the bar for fullscreen windows. */
    _setKeepBar(keep) {
        const lm = Main.layoutManager;
        const panelBox = lm.panelBox;
        const data = lm._trackedActors?.find(a => a.actor === panelBox);
        if (!data)
            return;
        if (keep) {
            if (this._trackData !== data) {
                this._trackData = data;
                this._origTrackFullscreen = data.trackFullscreen;
            }
            if (data.trackFullscreen) {
                data.trackFullscreen = false;
                // Shown unless the whole shell hides windows (lock screen, overview).
                if (global.window_group.visible)
                    panelBox.show();
                lm._queueUpdateRegions?.();
            }
        } else if (this._trackData) {
            this._trackData.trackFullscreen = this._origTrackFullscreen;
            lm._updateActorVisibility?.(this._trackData);
            lm._queueUpdateRegions?.();
            this._trackData = null;
        }
    }

    _sync() {
        const mode = this._settings.get_string('fullscreen-mode');
        this._syncReveal(mode === 'reveal');
        if (mode !== 'reveal')
            this._setKeepBar(mode === 'squeeze' || mode === 'overlay');

        const lm = Main.layoutManager;
        const panelBox = lm.panelBox;
        const monitor = lm.primaryMonitor;
        const barHeight = panelBox.visible ? Math.round(panelBox.height) : 0;

        const wanted = new Set();
        if (mode === 'squeeze' && monitor && barHeight > 0) {
            for (const actor of global.get_window_actors()) {
                const win = actor.meta_window;
                if (!win || !win.is_fullscreen() || win.minimized)
                    continue;
                if (win.get_monitor() !== lm.primaryIndex)
                    continue;
                wanted.add(actor);
                this._squeeze(actor, win, monitor, barHeight);
            }
        }
        for (const actor of [...this._squeezed.keys()]) {
            if (!wanted.has(actor))
                this._unsqueeze(actor);
        }
    }

    _squeeze(actor, win, monitor, barHeight) {
        const frame = win.get_frame_rect();
        const height = actor.height;
        if (height <= 0 || frame.height <= barHeight)
            return;
        // Keep the window's top edge in place, shrink it so its bottom stays
        // at the screen's bottom, then move it down below the bar.
        const scale = (frame.height - barHeight) / frame.height;
        const pivotY = (frame.y - actor.y) / height;
        if (!this._squeezed.has(actor)) {
            const id = actor.connect('destroy', () => this._squeezed.delete(actor));
            this._squeezed.set(actor, id);
        }
        if (actor.pivot_point.x !== 0 || Math.abs(actor.pivot_point.y - pivotY) > 1e-6)
            actor.set_pivot_point(0, pivotY);
        if (Math.abs(actor.scale_y - scale) > 1e-6)
            actor.scale_y = scale;
        if (actor.scale_x !== 1)
            actor.scale_x = 1;
        if (actor.translation_y !== barHeight)
            actor.translation_y = barHeight;
    }

    _unsqueeze(actor) {
        const id = this._squeezed.get(actor);
        this._squeezed.delete(actor);
        if (id)
            actor.disconnect(id);
        actor.scale_y = 1;
        actor.translation_y = 0;
        actor.set_pivot_point(0, 0);
    }

    // ---- Reveal: slide the bar down over a fullscreen app ------------------

    _syncReveal(on) {
        const monitor = Main.layoutManager.primaryMonitor;
        const fullscreen = on && !!monitor?.inFullscreen;
        if (!fullscreen) {
            this._hideRevealed(false);
            this._removeBarrier();
            if (!on)
                return;
            // Back to GNOME's normal hiding while nothing is fullscreen.
            this._setKeepBar(false);
            return;
        }
        if (!this._revealed)
            this._setKeepBar(false);
        this._ensureBarrier(monitor);
    }

    _ensureBarrier(monitor) {
        const rect = [monitor.x, monitor.y, monitor.width];
        if (this._barrier && this._barrierRect?.every((v, i) => v === rect[i]))
            return;
        this._removeBarrier();
        if ((global.backend.capabilities & Meta.BackendCapabilities.BARRIERS) === 0)
            return;
        this._pressure = new PressureBarrier(REVEAL_PRESSURE, REVEAL_PRESSURE_TIMEOUT_MS,
            Shell.ActionMode.NORMAL);
        this._pressure.connect('trigger', () => this._reveal());
        this._barrier = makeBarrier({
            x1: monitor.x, x2: monitor.x + monitor.width,
            y1: monitor.y, y2: monitor.y,
            directions: Meta.BarrierDirection.POSITIVE_Y,
        });
        this._pressure.addBarrier(this._barrier);
        this._barrierRect = rect;
    }

    _removeBarrier() {
        if (this._pressure) {
            this._pressure.destroy();
            this._pressure = null;
        }
        if (this._barrier) {
            this._barrier.destroy();
            this._barrier = null;
        }
        this._barrierRect = null;
    }

    /** Pushed against the top edge: slide the bar down over the app. */
    _reveal() {
        if (this._revealed)
            return;
        const panelBox = Main.layoutManager.panelBox;
        this._revealed = true;
        this._unredirectOff = true;
        setUnredirect(false);
        this._setKeepBar(true);
        panelBox.remove_all_transitions();
        panelBox.translation_y = -panelBox.height;
        panelBox.ease({
            translation_y: 0,
            duration: REVEAL_SLIDE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        this._awaySince = 0;
        if (!this._revealCheckId) {
            this._revealCheckId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REVEAL_CHECK_MS, () => {
                if (this._pointerAway())
                    this._awaySince ||= GLib.get_monotonic_time();
                else
                    this._awaySince = 0;
                if (this._awaySince && GLib.get_monotonic_time() - this._awaySince >= REVEAL_HIDE_AFTER_MS * 1000) {
                    this._revealCheckId = 0;
                    this._hideRevealed(true);
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _pointerAway() {
        if (Main.panel.menuManager?.activeMenu)
            return false;
        const panelBox = Main.layoutManager.panelBox;
        const [, y] = global.get_pointer();
        const [, boxY] = panelBox.get_transformed_position();
        return y > boxY + panelBox.height + 4;
    }

    _hideRevealed(animate) {
        if (this._revealCheckId) {
            GLib.source_remove(this._revealCheckId);
            this._revealCheckId = 0;
        }
        if (!this._revealed)
            return;
        this._revealed = false;
        const panelBox = Main.layoutManager.panelBox;
        const done = () => {
            panelBox.translation_y = 0;
            if (!this._revealed) {
                // Let GNOME hide it again for the fullscreen app.
                this._setKeepBar(false);
                if (this._unredirectOff) {
                    this._unredirectOff = false;
                    setUnredirect(true);
                }
            }
        };
        panelBox.remove_all_transitions();
        if (!animate) {
            done();
            return;
        }
        panelBox.ease({
            translation_y: -panelBox.height,
            duration: REVEAL_SLIDE_MS,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onStopped: done,
        });
    }
}
