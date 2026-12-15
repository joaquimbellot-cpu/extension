// Frosted Top Bar: a translucent, frosted-glass, optionally floating top bar.
// GNOME Shell 45+ (ESM extension format).
//
// How it works, in short:
//  * The look (colour, gradient, border, shadow, shape, height, and inside the
//    bar: text colour, sizes, spacing, hover highlight, clock font) is a small
//    stylesheet generated from the settings and loaded into the shell theme.
//    That way it also reaches icons added later by other extensions, such as a
//    music player indicator, and survives GNOME resetting the bar's inline
//    style when the Activities overview closes.
//  * The blur is either our own Shell.BlurEffect on a layer behind the bar,
//    or left to Blur my Shell.
//  * The lock screen look (clear or blurred wallpaper, darkness, tint) is in
//    lockscreen.js. That part keeps running while the screen is locked
//    ("unlock-dialog" session mode); the top bar part is switched off while
//    locked and back on after unlocking, as GNOME did before.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import St from 'gi://St';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {LockScreenLook} from './lockscreen.js';

const BMS_UUID = 'blur-my-shell@aunetx';
const BMS_PANEL_SCHEMA = 'org.gnome.shell.extensions.blur-my-shell.panel';
const EXTENSION_STATE_ACTIVE = 1; // "ENABLED" in GNOME 45, "ACTIVE" in 46+
const BLUR_EFFECT_NAME = 'frosted-top-bar-blur';

const PANEL_CLASS = 'fgb-panel';
const TINTED_CLASS = 'fgb-tinted';
const DARK_TEXT = '#1d1d1f';
const UPDATE_DELAY_MS = 80;

// Selectors. "#panel" plus our classes beats the theme's "#panel .panel-button".
const P = `#panel.${PANEL_CLASS}`;
const T = `#panel.${PANEL_CLASS}.${TINTED_CLASS}`;

const WEIGHTS = {normal: 400, medium: 500, semibold: 600, bold: 700};
const BUTTON_RADII = {pill: 999, rounded: 8, square: 0};

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

/** Parse "#rrggbb", "#rgb", "rgb(...)" or "rgba(...)" into [r, g, b, a]. */
function parseColor(str, fallback = [26, 27, 38, 1]) {
    const s = (str || '').trim();
    let m = /^#?([0-9a-f]{6})$/i.exec(s);
    if (m) {
        const n = parseInt(m[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
    }
    m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
    if (m)
        return [m[1], m[2], m[3]].map(h => parseInt(h + h, 16)).concat(1);
    m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
    if (m) {
        const rgb = [m[1], m[2], m[3]].map(v => clamp(Math.round(Number(v)), 0, 255));
        const a = m[4] === undefined ? 1 : clamp(Number(m[4]), 0, 1);
        return rgb.concat(a);
    }
    return fallback;
}

function rgba([r, g, b], a) {
    return `rgba(${r}, ${g}, ${b}, ${clamp(a, 0, 1).toFixed(3)})`;
}

function luminance([r, g, b]) {
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function sanitizeFont(str) {
    // Keep only characters that are safe inside a CSS string.
    return (str || '').replace(/[^\w\s\-.]/g, '').trim();
}

export default class FrostedTopBarExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._topBarOn = false;

        this._lockScreen = new LockScreenLook(this._settings);
        this._lockScreen.enable();

        this._sessionModeId = Main.sessionMode.connect('updated', () => this._syncSessionMode());
        this._syncSessionMode();
    }

    disable() {
        if (this._sessionModeId) {
            Main.sessionMode.disconnect(this._sessionModeId);
            this._sessionModeId = 0;
        }
        if (this._topBarOn)
            this._disableTopBar();
        this._lockScreen?.disable();
        this._lockScreen = null;
        this._settings = null;
    }

    /** The top bar look is only for the normal desktop, not the lock screen. */
    _syncSessionMode() {
        const locked = Main.sessionMode.isLocked || Main.sessionMode.currentMode === 'unlock-dialog';
        if (locked && this._topBarOn)
            this._disableTopBar();
        else if (!locked && !this._topBarOn)
            this._enableTopBar();
    }

    // ---- Top bar: switching on and off --------------------------------------

    _enableTopBar() {
        this._topBarOn = true;
        this._panel = Main.panel;
        this._inOverview = Main.overview.visible;
        this._blurBox = null;
        this._blurPieces = [];
        this._blurSignals = [];
        this._blurLaterId = 0;
        this._blurStrength = 0;
        this._updateId = 0;
        this._bmsSettings = null;
        this._bmsSettingsId = 0;
        this._cssFile = null;
        this._lastCss = null;
        this._customClock = null;
        this._clockTimerId = 0;
        this._clockTextId = 0;
        this._clockFormat = '';
        this._clockMoved = false;
        this._activitiesHidden = false;

        // Remember what was there before, so disable() can put it back exactly.
        const dateMenu = Main.panel.statusArea?.dateMenu ?? null;
        this._dateMenu = dateMenu;
        this._clockLabel = dateMenu?._clockDisplay ?? null;
        const clockBox = dateMenu?.container ?? null;
        this._clockOrigParent = clockBox?.get_parent() ?? null;
        this._clockOrigIndex = this._clockOrigParent
            ? this._clockOrigParent.get_children().indexOf(clockBox) : -1;

        this._panel.add_style_class_name(PANEL_CLASS);

        this._settingsId = this._settings.connect('changed', (_s, key) => {
            if (!key.startsWith('lockscreen-'))
                this._queueUpdate();
        });
        this._overviewShowingId = Main.overview.connect('showing', () => {
            this._inOverview = true;
            this._update();
        });
        this._overviewHidingId = Main.overview.connect('hiding', () => {
            this._inOverview = false;
            this._update();
        });
        this._extStateId = Main.extensionManager.connect('extension-state-changed', (_m, ext) => {
            if (ext?.uuid === BMS_UUID) {
                this._watchBlurMyShell();
                this._queueUpdate();
            }
        });
        this._themeContext = St.ThemeContext.get_for_stage(global.stage);

        this._watchBlurMyShell();
        this._update();
    }

    _disableTopBar() {
        this._topBarOn = false;
        if (this._updateId) {
            GLib.source_remove(this._updateId);
            this._updateId = 0;
        }
        this._settings?.disconnect(this._settingsId);
        Main.overview.disconnect(this._overviewShowingId);
        Main.overview.disconnect(this._overviewHidingId);
        Main.extensionManager.disconnect(this._extStateId);
        this._unwatchBlurMyShell();

        this._removeBlur();
        this._setCustomClock('');
        this._placeClock('center');
        this._setActivitiesHidden(false);
        this._unloadStylesheet(true);

        if (this._panel) {
            this._panel.remove_style_class_name(PANEL_CLASS);
            this._panel.remove_style_class_name(TINTED_CLASS);
        }

        this._panel = null;
        this._dateMenu = null;
        this._clockLabel = null;
        this._clockOrigParent = null;
        this._themeContext = null;
    }

    // ---- Blur my Shell cooperation -------------------------------------

    _watchBlurMyShell() {
        this._unwatchBlurMyShell();
        const ext = Main.extensionManager.lookup(BMS_UUID);
        if (!ext || ext.state !== EXTENSION_STATE_ACTIVE)
            return;
        try {
            let source = Gio.SettingsSchemaSource.get_default();
            const dir = ext.dir.get_child('schemas');
            if (dir.query_exists(null))
                source = Gio.SettingsSchemaSource.new_from_directory(dir.get_path(), source, false);
            const schema = source.lookup(BMS_PANEL_SCHEMA, true);
            if (schema && schema.has_key('blur')) {
                this._bmsSettings = new Gio.Settings({settings_schema: schema});
                this._bmsSettingsId = this._bmsSettings.connect('changed::blur', () => this._queueUpdate());
            }
        } catch (e) {
            console.log(`[Frosted Top Bar] Could not read Blur my Shell settings: ${e}`);
        }
    }

    _unwatchBlurMyShell() {
        if (this._bmsSettings && this._bmsSettingsId)
            this._bmsSettings.disconnect(this._bmsSettingsId);
        this._bmsSettings = null;
        this._bmsSettingsId = 0;
    }

    _blurMyShellBlursPanel() {
        const ext = Main.extensionManager.lookup(BMS_UUID);
        if (!ext || ext.state !== EXTENSION_STATE_ACTIVE)
            return false;
        // If we could not read its settings, assume its (default-on) panel blur is active.
        return this._bmsSettings ? this._bmsSettings.get_boolean('blur') : true;
    }

    // ---- Built-in blur -------------------------------------------------
    //
    // GNOME draws the top bar into its own off-screen buffer (offscreen
    // redirect ALWAYS), so a background blur placed on Main.panel only sees
    // that empty buffer. Instead the blur lives on a separate layer just
    // below the bar's box, kept on top of the bar's position. It is split into
    // three pieces that leave out the rounded corners, so no square blurry
    // patches show outside the bar's rounded shape.

    _ensureBlur(strength) {
        this._blurStrength = strength;
        if (!this._blurBox) {
            const panelBox = Main.layoutManager.panelBox;
            this._blurBox = new St.Widget({name: 'frosted-top-bar-blur', reactive: false});
            this._blurPieces = [];
            for (let i = 0; i < 3; i++) {
                const piece = new St.Widget({reactive: false});
                const effect = new Shell.BlurEffect({mode: Shell.BlurMode.BACKGROUND, brightness: 1.0});
                piece.add_effect_with_name(BLUR_EFFECT_NAME, effect);
                this._blurBox.add_child(piece);
                this._blurPieces.push({piece, effect});
            }
            Main.layoutManager.uiGroup.insert_child_below(this._blurBox, panelBox);
            const queue = () => this._queueBlurSync();
            this._blurSignals = [
                [this._panel, this._panel.connect('notify::allocation', queue)],
                [panelBox, panelBox.connect('notify::allocation', queue)],
                [panelBox, panelBox.connect('notify::translation-y', queue)],
                [panelBox, panelBox.connect('notify::visible', queue)],
            ];
        }
        this._syncBlur();
    }

    _queueBlurSync() {
        if (this._blurLaterId)
            return;
        this._blurLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._blurLaterId = 0;
            this._syncBlur();
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncBlur() {
        if (!this._blurBox || !this._panel)
            return;
        const panelBox = Main.layoutManager.panelBox;
        this._blurBox.visible = panelBox.visible;

        const [x, y] = this._panel.get_transformed_position();
        const [w, h] = this._panel.get_transformed_size();
        this._blurBox.set_position(Math.round(x), Math.round(y));

        // Same corner rounding as the bar (St clamps it to half the height).
        const s = this._settings;
        const scale = this._themeContext?.scale_factor ?? 1;
        const radius = Math.min(s.get_int('corner-radius') * scale, h / 2, w / 2);
        const floating = s.get_boolean('floating');
        const rt = Math.ceil(floating && s.get_boolean('round-top') ? radius : 0);
        const rb = Math.ceil(floating && s.get_boolean('round-bottom') ? radius : 0);
        const r = Math.max(rt, rb);
        const W = Math.round(w), H = Math.round(h);
        const boxes = [
            [r, 0, W - 2 * r, H], // middle, full height
            [0, rt, r, H - rt - rb], // left end, between the corners
            [W - r, rt, r, H - rt - rb], // right end, between the corners
        ];

        const strength = this._blurStrength;
        this._blurPieces.forEach(({piece, effect}, i) => {
            const [bx, by, bw, bh] = boxes[i];
            if (bw <= 0 || bh <= 0) {
                piece.hide();
                return;
            }
            piece.set_position(bx, by);
            piece.set_size(bw, bh);
            piece.show();
            // GNOME 46+ uses "radius", GNOME 45 uses "sigma".
            if ('radius' in effect) {
                if (effect.radius !== strength * scale)
                    effect.radius = strength * scale;
            } else if (effect.sigma !== Math.max(1, strength * scale / 2)) {
                effect.sigma = Math.max(1, strength * scale / 2);
            }
        });
    }

    _removeBlur() {
        if (this._blurLaterId) {
            global.compositor.get_laters().remove(this._blurLaterId);
            this._blurLaterId = 0;
        }
        for (const [obj, id] of this._blurSignals)
            obj.disconnect(id);
        this._blurSignals = [];
        this._blurPieces = [];
        this._blurBox?.destroy();
        this._blurBox = null;
    }

    // ---- Generated stylesheet ------------------------------------------

    _stylesheetPath() {
        return GLib.build_filenamev([GLib.get_user_cache_dir(), this.uuid, 'panel.css']);
    }

    _applyStylesheet(css) {
        if (css === this._lastCss)
            return;
        this._unloadStylesheet(false);
        try {
            const path = this._stylesheetPath();
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
            GLib.file_set_contents(path, new TextEncoder().encode(css));
            const file = Gio.File.new_for_path(path);
            this._themeContext.get_theme().load_stylesheet(file);
            this._cssFile = file;
            this._lastCss = css;
        } catch (e) {
            console.error(`[Frosted Top Bar] Could not load the generated stylesheet: ${e}`);
        }
    }

    _unloadStylesheet(deleteFile) {
        if (this._cssFile) {
            try {
                St.ThemeContext.get_for_stage(global.stage).get_theme().unload_stylesheet(this._cssFile);
            } catch (e) {
                console.log(`[Frosted Top Bar] Could not unload stylesheet: ${e}`);
            }
            if (deleteFile) {
                try {
                    this._cssFile.delete(null);
                } catch (_e) {
                    // Already gone: nothing to do.
                }
            }
        }
        this._cssFile = null;
        this._lastCss = null;
    }

    _buildStylesheet(o) {
        const lines = ['/* Generated by Frosted Top Bar. Changes here are overwritten. */'];
        const rule = (selectors, body) => {
            const decls = body.filter(Boolean);
            if (decls.length)
                lines.push(`${selectors.join(',\n')} {\n  ${decls.join('\n  ')}\n}`);
        };

        // The bar itself: shape always, glass while tinted.
        rule([P], o.bar);
        rule([T], o.glass);

        // Every item on the bar (also icons added by other extensions).
        rule([`${P} .panel-button`], [
            `-natural-hpadding: ${o.spacing}px;`,
            `-minimum-hpadding: ${Math.max(2, Math.round(o.spacing * 0.6))}px;`,
            `border-radius: ${o.buttonRadius}px;`,
            o.weight ? `font-weight: ${o.weight};` : '',
            o.textSize !== 100 ? `font-size: ${o.textSize}%;` : '',
        ]);
        rule([`${P} .panel-button .clock`], [`border-radius: ${o.buttonRadius}px;`]);

        if (o.iconSize !== 100) {
            rule([`${P} .panel-button .system-status-icon`],
                [`icon-size: ${(1.091 * o.iconSize / 100).toFixed(3)}em;`]);
        }

        // Hover and "menu open" highlight. The clock draws its highlight on
        // the inner label, so it gets its own selectors. White highlights by
        // default (also in the clear overview bar); dark ones on light glass.
        const highlight = (pre, ink) => {
            const shade = a => `inset 0 0 0 100px ${rgba(ink, a)}`;
            const dark = ink[0] === 0;
            const hover = o.hover ? shade(dark ? 0.10 : 0.17) : 'none';
            const active = shade(dark ? 0.16 : 0.28);
            const activeHover = o.hover ? shade(dark ? 0.20 : 0.32) : active;
            rule([`${pre} .panel-button:hover`, `${pre} .panel-button:focus`,
                `${pre} .panel-button.clock-display:hover .clock`, `${pre} .panel-button.clock-display:focus .clock`],
            [`box-shadow: ${hover};`]);
            rule([`${pre} .panel-button:active`, `${pre} .panel-button:checked`,
                `${pre} .panel-button.clock-display:active .clock`, `${pre} .panel-button.clock-display:checked .clock`],
            [`box-shadow: ${active};`]);
            rule([`${pre} .panel-button:active:hover`, `${pre} .panel-button:checked:hover`,
                `${pre} .panel-button.clock-display:active:hover .clock`, `${pre} .panel-button.clock-display:checked:hover .clock`],
            [`box-shadow: ${activeHover};`]);
        };
        highlight(P, [255, 255, 255]);
        if (o.darkText)
            highlight(T, [0, 0, 0]);

        // Text and icon colour (only while the glass is showing).
        if (o.textColor) {
            rule([`${T} .panel-button`, `${T} .panel-button:hover`, `${T} .panel-button:active`,
                `${T} .panel-button:checked`, `${T} .panel-button:focus`,
                `${T} .panel-button .clock`, `${T} .panel-button StLabel`, `${T} .panel-button StIcon`],
            [`color: ${o.textColor};`]);
            rule([`${T} #panelActivities .workspace-dot`], [`background-color: ${o.textColor};`]);
        }

        // Clock.
        rule([`${P} .panel-button .clock`], [
            o.modernClock ? 'font-weight: 600;' : '',
            o.modernClock ? 'font-feature-settings: "tnum";' : '',
            o.clockFont ? `font-family: "${o.clockFont}";` : '',
            o.clockSize !== 100 ? `font-size: ${o.clockSize}%;` : '',
        ]);

        // Keep GNOME's red "recording" and orange "sharing" pills as they are.
        // (Same specificity as the rules above, so these must come last.)
        for (const pre of [P, T]) {
            rule([`${pre} .panel-button.screen-recording-indicator:hover`, `${pre} .panel-button.screen-recording-indicator:focus`],
                ['box-shadow: inset 0 0 0 100px #d61f2d;', 'color: whitesmoke;']);
            rule([`${pre} .panel-button.screen-recording-indicator:active`, `${pre} .panel-button.screen-recording-indicator:checked`],
                ['box-shadow: inset 0 0 0 100px #e02a37;', 'color: whitesmoke;']);
            rule([`${pre} .panel-button.screen-sharing-indicator:hover`, `${pre} .panel-button.screen-sharing-indicator:focus`],
                ['box-shadow: inset 0 0 0 100px #ff861a;', 'color: whitesmoke;']);
            rule([`${pre} .panel-button.screen-sharing-indicator:active`, `${pre} .panel-button.screen-sharing-indicator:checked`],
                ['box-shadow: inset 0 0 0 100px #ff902e;', 'color: whitesmoke;']);
        }
        if (o.textColor) {
            const pills = ['screen-recording-indicator', 'screen-sharing-indicator'];
            rule(pills.flatMap(c => [`${T} .panel-button.${c}`,
                `${T} .panel-button.${c} StLabel`, `${T} .panel-button.${c} StIcon`]),
            ['color: whitesmoke;']);
        }

        return `${lines.join('\n\n')}\n`;
    }

    // ---- Clock: position and custom text --------------------------------

    _placeClock(pos) {
        const box = this._dateMenu?.container;
        if (!box || !this._clockOrigParent)
            return;
        if (pos === 'center' && !this._clockMoved)
            return;

        const panel = Main.panel;
        let target, index;
        if (pos === 'left') {
            target = panel._leftBox;
            index = -1;
        } else if (pos === 'right') {
            target = panel._rightBox;
            index = -1;
        } else {
            target = this._clockOrigParent;
            index = this._clockOrigIndex;
        }
        if (!target)
            return;

        const parent = box.get_parent();
        if (parent === target && pos !== 'center')
            return;
        // Adding an actor to a parent shows it. Keep it hidden if GNOME hid
        // it (the lock screen hides the top bar clock).
        const wasVisible = box.visible;
        if (parent)
            parent.remove_child(box);
        const n = target.get_n_children();
        if (index < 0 || index > n)
            target.add_child(box);
        else
            target.insert_child_at_index(box, index);
        box.visible = wasVisible;
        this._clockMoved = pos !== 'center';
    }

    _setCustomClock(format) {
        format = format || '';
        if (!this._clockLabel)
            return;

        if (!format) {
            if (this._clockTimerId) {
                GLib.source_remove(this._clockTimerId);
                this._clockTimerId = 0;
            }
            if (this._clockTextId) {
                this._clockLabel.disconnect(this._clockTextId);
                this._clockTextId = 0;
            }
            if (this._customClock) {
                this._customClock.destroy();
                this._customClock = null;
            }
            this._clockLabel.show();
            this._clockFormat = '';
            return;
        }

        if (!this._customClock) {
            this._customClock = new St.Label({
                style_class: 'clock',
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._customClock.clutter_text.y_align = Clutter.ActorAlign.CENTER;
            const parent = this._clockLabel.get_parent();
            parent.insert_child_above(this._customClock, this._clockLabel);
            this._clockLabel.hide();
            // GNOME's own clock changes its text every minute (and after
            // suspend or a time zone change): follow it.
            this._clockTextId = this._clockLabel.connect('notify::text', () => this._tickClock());
        }
        if (format !== this._clockFormat) {
            this._clockFormat = format;
            this._tickClock();
            this._scheduleClockTick();
        }
    }

    _tickClock() {
        if (!this._customClock)
            return;
        let text = null;
        try {
            text = GLib.DateTime.new_now_local().format(this._clockFormat);
        } catch (_e) {
            text = null;
        }
        this._customClock.text = text ?? this._clockLabel.text;
    }

    _scheduleClockTick() {
        if (this._clockTimerId) {
            GLib.source_remove(this._clockTimerId);
            this._clockTimerId = 0;
        }
        // Only formats that show seconds need our own timer.
        if (!this._customClock || !/%[-_0^#]?[SsTrXc]/.test(this._clockFormat))
            return;
        const now = GLib.DateTime.new_now_local();
        const delay = Math.max(20, 1000 - Math.floor(now.get_microsecond() / 1000));
        this._clockTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._clockTimerId = 0;
            this._tickClock();
            this._scheduleClockTick();
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---- Other items ----------------------------------------------------

    _setActivitiesHidden(hide) {
        const box = Main.panel.statusArea?.activities?.container;
        if (!box)
            return;
        if (hide) {
            box.hide();
            this._activitiesHidden = true;
        } else if (this._activitiesHidden) {
            // Only bring it back where GNOME shows it (not on the lock screen).
            const left = Main.sessionMode.panel?.left;
            if (!Array.isArray(left) || left.includes('activities'))
                box.show();
            this._activitiesHidden = false;
        }
    }

    // ---- Applying the look ---------------------------------------------

    _queueUpdate() {
        if (this._updateId)
            return;
        this._updateId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, UPDATE_DELAY_MS, () => {
            this._updateId = 0;
            this._update();
            return GLib.SOURCE_REMOVE;
        });
    }

    _update() {
        if (!this._panel || !this._settings)
            return;
        const s = this._settings;

        const tint = parseColor(s.get_string('tint-color'));
        const alpha = 1 - clamp(s.get_int('transparency'), 0, 100) / 100;
        const gradient = s.get_boolean('gradient');
        const tint2 = parseColor(s.get_string('gradient-color'), tint);
        const floating = s.get_boolean('floating');
        const radius = Math.max(0, s.get_int('corner-radius'));
        const roundTop = s.get_boolean('round-top');
        const roundBottom = s.get_boolean('round-bottom');
        const height = Math.max(20, s.get_int('bar-height'));
        const padding = Math.max(0, s.get_int('bar-padding'));
        const borderWidth = clamp(s.get_int('border-width'), 0, 5);
        const borderColor = parseColor(s.get_string('border-color'), [255, 255, 255, 0.12]);
        const shadow = s.get_boolean('shadow');
        const shadowSize = Math.max(0, s.get_int('shadow-size'));
        const shadowOpacity = clamp(s.get_int('shadow-opacity'), 0, 100) / 100;
        const strength = Math.max(0, s.get_int('blur-strength'));
        const mode = s.get_string('blur-mode');
        const showGlass = !this._inOverview || s.get_boolean('keep-in-overview');

        // ---- The bar itself ----
        // This goes into the generated stylesheet, not an inline style:
        // GNOME clears Main.panel's inline style whenever the overview closes.
        // Shape and size always apply. The glass (colour, gradient, border
        // colour, shadow) only applies while the bar has the "tinted" class,
        // which is taken off in the Activities overview (unless the user keeps
        // the glass there), so GNOME's clear overview bar shows through.
        // When not floating, the bar is a plain full-width strip: square
        // corners and only a bottom edge line, so it fills the whole top of
        // the screen exactly where GNOME's bar (and Blur my Shell's blur) is.
        const tl = floating && roundTop ? radius : 0;
        const br = floating && roundBottom ? radius : 0;
        const sides = s.get_int('gap-sides');
        const borderCss = floating
            ? `border: ${borderWidth}px solid transparent;`
            : `border: 0 solid transparent; border-bottom-width: ${borderWidth}px;`;
        const bar = [
            `height: ${Math.max(16, height - (floating ? 2 : 1) * borderWidth)}px;`,
            `padding: 0 ${padding}px;`,
            `border-radius: ${tl}px ${tl}px ${br}px ${br}px;`,
            borderCss,
            // Gaps from the screen edges. St copies CSS margins onto the actor
            // on every restyle, so they must live here (not as Clutter margins).
            floating
                ? `margin: ${s.get_int('gap-top')}px ${sides}px ${s.get_int('gap-bottom')}px ${sides}px;`
                : 'margin: 0;',
        ];
        // "!important" plus a more specific selector, so the tint also wins
        // over Blur my Shell's "Override background" panel styles.
        const glass = [
            `background-color: ${rgba(tint, alpha)} !important;`,
            `border-color: ${borderWidth > 0 ? rgba(borderColor, borderColor[3]) : 'transparent'} !important;`,
            floating && shadow && shadowSize > 0 && shadowOpacity > 0
                ? `box-shadow: 0 ${Math.round(shadowSize / 3)}px ${shadowSize}px 0 rgba(0, 0, 0, ${shadowOpacity.toFixed(2)}) !important;`
                : 'box-shadow: none !important;',
        ];
        if (gradient) {
            glass.push(`background-gradient-direction: ${s.get_string('gradient-direction') === 'vertical' ? 'vertical' : 'horizontal'} !important;`);
            glass.push(`background-gradient-start: ${rgba(tint, alpha)} !important;`);
            glass.push(`background-gradient-end: ${rgba(tint2, alpha)} !important;`);
        } else {
            glass.push('background-gradient-direction: none !important;');
        }

        // ---- Text and icon colour ----
        let textColor = null;
        let darkText = false;
        const textMode = s.get_string('text-color-mode');
        if (textMode === 'custom') {
            const c = parseColor(s.get_string('text-color'), [255, 255, 255, 1]);
            textColor = rgba(c, c[3]);
            darkText = luminance(c) < 0.5;
        } else if (textMode === 'dark') {
            textColor = DARK_TEXT;
            darkText = true;
        } else if (textMode === 'light') {
            textColor = '#ffffff';
        } else {
            // Automatic: dark text on light, fairly opaque glass.
            const avg = gradient ? tint.map((v, i) => (v + tint2[i]) / 2) : tint;
            if (alpha >= 0.45 && luminance(avg) > 0.6) {
                textColor = DARK_TEXT;
                darkText = true;
            }
        }
        // The colour rules only apply while this class is on the bar, so the
        // clear overview bar keeps GNOME's white text without reloading CSS.
        this._toggleClass(TINTED_CLASS, showGlass);

        const buttonShape = s.get_string('button-shape');
        const weightKey = s.get_string('text-weight');
        const css = this._buildStylesheet({
            bar,
            glass,
            spacing: clamp(s.get_int('item-spacing'), 2, 24),
            buttonRadius: BUTTON_RADII[buttonShape] ?? 999,
            weight: WEIGHTS[weightKey] ?? null,
            textSize: clamp(s.get_int('text-size'), 70, 150),
            iconSize: clamp(s.get_int('icon-size'), 70, 150),
            hover: s.get_boolean('hover-highlight'),
            darkText,
            textColor,
            modernClock: s.get_boolean('modern-clock'),
            clockFont: sanitizeFont(s.get_string('clock-font')),
            clockSize: clamp(s.get_int('clock-size'), 70, 160),
        });
        this._applyStylesheet(css);

        // ---- Items on the bar ----
        this._setActivitiesHidden(s.get_boolean('hide-activities'));
        this._placeClock(s.get_string('clock-position'));
        this._setCustomClock(s.get_string('clock-format').trim());

        // ---- Blur: our own, or leave it to Blur my Shell, or none ----
        const useOwnBlur = showGlass && strength > 0 &&
            (mode === 'own' || (mode === 'auto' && !this._blurMyShellBlursPanel()));
        if (useOwnBlur)
            this._ensureBlur(strength);
        else
            this._removeBlur();
    }

    _toggleClass(name, on) {
        if (on)
            this._panel.add_style_class_name(name);
        else
            this._panel.remove_style_class_name(name);
    }
}
