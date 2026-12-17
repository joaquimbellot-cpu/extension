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
//   overlay  The bar stays on top of the fullscreen window.
//   hide     GNOME's normal behaviour: the bar hides.

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const RESYNC_DELAY_MS = 350; // after GNOME's own fullscreen animation

export class FullscreenKeeper {
    constructor(settings) {
        this._settings = settings;
        this._squeezed = new Map(); // window actor -> its "destroy" handler id
        this._signals = [];
        this._laterId = 0;
        this._timeoutId = 0;
        this._trackData = null;
        this._origTrackFullscreen = true;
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
}
