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
//  * A black strip can fill the space around a floating bar, and the bar can
//    turn solid and close its gaps while a window touches it (maximised or
//    snapped to the top), so no space looks wasted. The solid bar can take
//    the colour of the top of that window (Chrome's tab strip, an app's
//    header bar), found by reading a few pixels just below the bar, so the
//    bar and the window look like one piece.
//  * What happens with fullscreen apps is in fullscreen.js.
//  * The RAM ring with its computer details menu, the internet speed, the
//    coffee cup (keep awake) and the workspace numbers are in widgets.js.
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

import {FullscreenKeeper} from './fullscreen.js';
import {LockScreenLook} from './lockscreen.js';
import {CupButton, KeepAwake, NetSpeed, RamButton, SystemStats, WorkspaceNumbers} from './widgets.js';

const BMS_UUID = 'blur-my-shell@aunetx';
const BMS_PANEL_SCHEMA = 'org.gnome.shell.extensions.blur-my-shell.panel';
const EXTENSION_STATE_ACTIVE = 1; // "ENABLED" in GNOME 45, "ACTIVE" in 46+
const BLUR_EFFECT_NAME = 'frosted-top-bar-blur';

const PANEL_CLASS = 'fgb-panel';
const TINTED_CLASS = 'fgb-tinted';
const ISLAND_CLASS = 'fgb-island';
const QS_CLASS = 'fgb-qs';
const SOLID_CLASS = 'fgb-solid';
const BACKDROP_CLASS = 'fgb-backdrop';
const SOLID_CHECK_DELAY_MS = 60;
// Matching the window's colour: where and when to look.
const MATCH_DELAYS_MS = [140, 700]; // after a change: soon, and once animations are done
const MATCH_POLL_MS = 2000; // while a window touches the bar (catches tab or theme changes)
const MATCH_XS = [0.06, 0.14, 0.22, 0.30, 0.70, 0.78, 0.86, 0.94]; // away from the middle (notifications)
const MATCH_MIN_VOTES = 3;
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

/**
 * The colour of one pixel of the screen, as [r, g, b], or null.
 * Shell.Screenshot.pick_color paints just that pixel, so it is cheap.
 * GNOME 45 and 46 give a Clutter.Color, 47+ a Cogl.Color: both have
 * red/green/blue.
 */
function pickColor(shot, x, y) {
    return new Promise(resolve => {
        try {
            shot.pick_color(x, y, (obj, res) => {
                try {
                    const out = obj.pick_color_finish(res);
                    const c = Array.isArray(out) ? out[out.length - 1] : out;
                    resolve(c && 'red' in c ? [c.red, c.green, c.blue] : null);
                } catch (_e) {
                    resolve(null);
                }
            });
        } catch (_e) {
            resolve(null);
        }
    });
}

/** The colour most of the samples agree on, or null if they do not agree. */
function commonColor(samples) {
    const groups = new Map();
    for (const c of samples) {
        if (!c)
            continue;
        const key = ((c[0] >> 3) << 10) | ((c[1] >> 3) << 5) | (c[2] >> 3);
        const g = groups.get(key) ?? {n: 0, sum: [0, 0, 0]};
        g.n++;
        g.sum = g.sum.map((v, i) => v + c[i]);
        groups.set(key, g);
    }
    let best = null;
    for (const g of groups.values()) {
        if (!best || g.n > best.n)
            best = g;
    }
    if (!best || best.n < MATCH_MIN_VOTES)
        return null;
    return best.sum.map(v => Math.round(v / best.n));
}

function sameColor(a, b) {
    if (!a || !b)
        return a === b;
    return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= 6;
}

export default class FrostedTopBarExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._topBarOn = false;
        // Keep awake belongs to the whole extension, not only the top bar
        // part, so it stays on while the screen is locked by hand.
        this._keepAwake = new KeepAwake();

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
        this._keepAwake?.destroy();
        this._keepAwake = null;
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
        this._solid = false;
        this._winWatch = null;
        this._solidCheckId = 0;
        this._matchColor = null;
        this._matchOn = false;
        this._matchTimers = [];
        this._matchPollId = 0;
        this._matchBusy = false;
        this._matchAgain = false;
        this._matchFocusId = 0;
        this._matchShowId = 0;
        this._stats = null;
        this._widgets = {};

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

        this._fullscreen = new FullscreenKeeper(this._settings);
        this._fullscreen.enable();
    }

    _disableTopBar() {
        this._fullscreen?.disable();
        this._fullscreen = null;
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

        this._stopWindowWatch();
        this._syncColorMatch(false);
        this._destroyWidgets();
        this._removeBlur();
        this._setCustomClock('');
        this._placeClock('center');
        this._setActivitiesHidden(false);
        this._syncIslands(false);
        this._markSystemIcons(false);
        this._unloadStylesheet(true);

        if (this._panel) {
            this._panel.remove_style_class_name(PANEL_CLASS);
            this._panel.remove_style_class_name(TINTED_CLASS);
            this._panel.remove_style_class_name(SOLID_CLASS);
        }
        Main.layoutManager.panelBox.remove_style_class_name(BACKDROP_CLASS);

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
        // Solid while a window touches the bar: no gaps, no rounding, no see-through.
        rule([`${P}.${SOLID_CLASS}`], o.solidBar);
        rule([`${T}.${SOLID_CLASS}`], o.solidGlass);
        // The strip behind a floating bar.
        rule([`#panelBox.${BACKDROP_CLASS}`], [`background-color: ${o.backdropColor};`]);

        // One font for everything on the bar (and its details menu).
        if (o.barFont) {
            rule([P, `${P} .panel-button`, '.fgb-details'], [`font-family: "${o.barFont}";`]);
        }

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

        // Glass bubbles around each item (the clock, each icon), or glass
        // islands around each side of the bar. Like a drop of glass: lit
        // from above (bright top edge, darker bottom edge) with a soft shadow.
        // Bright glass on light windows, clear white glass on dark ones. (The
        // theme gives each item a 3 px clear border; 1 px edge + 2 px margin
        // keeps the same size.) The system icons (network, sound, battery...)
        // share one button, so each of them gets its own bubble instead.
        const S = `${T}.${SOLID_CLASS}`;
        const bubble = (pre, dark) => {
            const glass = dark ? [
                'background-gradient-direction: vertical;',
                'background-gradient-start: rgba(255, 255, 255, 0.96);',
                'background-gradient-end: rgba(255, 255, 255, 0.60);',
                'border: 1px solid rgba(0, 0, 0, 0.07);',
                'border-top-color: rgba(255, 255, 255, 1);',
                'border-bottom-color: rgba(0, 0, 0, 0.13);',
                'box-shadow: 0 1px 4px 0 rgba(0, 0, 0, 0.16);',
            ] : [
                'background-gradient-direction: vertical;',
                'background-gradient-start: rgba(255, 255, 255, 0.27);',
                'background-gradient-end: rgba(255, 255, 255, 0.08);',
                'border: 1px solid rgba(255, 255, 255, 0.22);',
                'border-top-color: rgba(255, 255, 255, 0.55);',
                'border-bottom-color: rgba(255, 255, 255, 0.10);',
                'box-shadow: 0 2px 6px 0 rgba(0, 0, 0, 0.30);',
            ];
            if (o.itemStyle === 'bubbles') {
                rule([`${pre} .panel-button`], [...glass, 'border-radius: 999px;', 'margin: 2px 2px;']);
                // The system icons' button: no bubble of its own...
                rule([`${pre} .panel-button.${QS_CLASS}`], [
                    'background-gradient-direction: none;', 'background-color: transparent;',
                    'border: 0 solid transparent;', 'box-shadow: none;', 'margin: 2px 0;',
                    '-natural-hpadding: 0;', '-minimum-hpadding: 0;',
                ]);
                // ...one around each icon in it instead.
                rule([`${pre} .${QS_CLASS} .panel-status-indicators-box .panel-status-indicators-box`],
                    [...glass, 'border-radius: 999px;', `padding: 0 ${Math.max(4, o.spacing - 2)}px;`, 'margin: 0 2px;']);
            } else if (o.itemStyle === 'islands') {
                rule([`${pre} .${ISLAND_CLASS}`], [...glass, 'border-radius: 999px;', 'margin: 2px 3px;', 'padding: 0 3px;']);
                rule([`${pre} .${ISLAND_CLASS} .panel-button`], ['border-radius: 999px;']);
            }
        };
        if (o.itemStyle === 'bubbles' || o.itemStyle === 'islands') {
            bubble(P, false);
            if (o.darkText)
                bubble(T, true);
            if (o.solidText)
                bubble(S, o.solidDark);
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
        // Solid in the colour of the window under it: its own text colour.
        if (o.solidText)
            highlight(S, o.solidDark ? [0, 0, 0] : [255, 255, 255]);

        // Text and icon colour (only while the glass is showing).
        // Workspace numbers: the one you are on is brighter, with a soft pill.
        // (St has no :not(), so the dimmer colour of the others is set here.)
        const wsRules = (pre, ink) => {
            rule([`${pre} .fgb-ws-number`], [`color: ${rgba(ink, ink[3] * 0.6)};`]);
            rule([`${pre} .fgb-ws-number:hover`], [`background-color: ${rgba(ink, 0.14)};`]);
            rule([`${pre} .fgb-ws-number.fgb-ws-active`],
                [`color: ${rgba(ink, ink[3])};`, `background-color: ${rgba(ink, 0.22)};`]);
        };
        wsRules(P, [255, 255, 255, 1]);
        if (o.textColor)
            wsRules(T, parseColor(o.textColor, [255, 255, 255, 1]));
        if (o.solidText)
            wsRules(S, parseColor(o.solidText, [255, 255, 255, 1]));

        // Details menu in the colour of the bar, with white text. (Its rows
        // are not clickable, which GNOME shows as grey text, so set it here.)
        if (o.menuColor) {
            rule(['.popup-menu-content.fgb-details'], [`background-color: ${o.menuColor};`, 'color: #ffffff;']);
            rule(['.fgb-details .popup-inactive-menu-item', '.fgb-details .popup-inactive-menu-item:insensitive'],
                ['color: #ffffff;']);
            rule(['.fgb-details .fgb-d-dim'], ['color: rgba(255, 255, 255, 0.6);']);
        }

        const textRules = (pre, color) => {
            rule([`${pre} .panel-button`, `${pre} .panel-button:hover`, `${pre} .panel-button:active`,
                `${pre} .panel-button:checked`, `${pre} .panel-button:focus`,
                `${pre} .panel-button .clock`, `${pre} .panel-button StLabel`, `${pre} .panel-button StIcon`],
            [`color: ${color};`]);
            rule([`${pre} #panelActivities .workspace-dot`], [`background-color: ${color};`]);
        };
        if (o.textColor)
            textRules(T, o.textColor);
        if (o.solidText)
            textRules(S, o.solidText);

        // Clock.
        rule([`${P} .panel-button .clock`], [
            o.modernClock ? 'font-weight: 600;' : '',
            o.modernClock ? 'font-feature-settings: "tnum";' : '',
            o.clockFont ? `font-family: "${o.clockFont}";` : '',
            o.clockSize !== 100 ? `font-size: ${o.clockSize}%;` : '',
        ]);

        // Keep GNOME's red "recording" and orange "sharing" pills as they are.
        // (Same specificity as the rules above, so these must come last.)
        for (const pre of o.solidText ? [P, T, S] : [P, T]) {
            rule([`${pre} .panel-button.screen-recording-indicator:hover`, `${pre} .panel-button.screen-recording-indicator:focus`],
                ['box-shadow: inset 0 0 0 100px #d61f2d;', 'color: whitesmoke;']);
            rule([`${pre} .panel-button.screen-recording-indicator:active`, `${pre} .panel-button.screen-recording-indicator:checked`],
                ['box-shadow: inset 0 0 0 100px #e02a37;', 'color: whitesmoke;']);
            rule([`${pre} .panel-button.screen-sharing-indicator:hover`, `${pre} .panel-button.screen-sharing-indicator:focus`],
                ['box-shadow: inset 0 0 0 100px #ff861a;', 'color: whitesmoke;']);
            rule([`${pre} .panel-button.screen-sharing-indicator:active`, `${pre} .panel-button.screen-sharing-indicator:checked`],
                ['box-shadow: inset 0 0 0 100px #ff902e;', 'color: whitesmoke;']);
        }
        for (const pre of [o.textColor ? T : null, o.solidText ? S : null].filter(Boolean)) {
            const pills = ['screen-recording-indicator', 'screen-sharing-indicator'];
            rule(pills.flatMap(c => [`${pre} .panel-button.${c}`,
                `${pre} .panel-button.${c} StLabel`, `${pre} .panel-button.${c} StIcon`]),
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
        const backdrop = floating && s.get_boolean('backdrop');
        const smartSolid = s.get_boolean('smart-solid');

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

        // Solid: the same bar without gaps, rounding, edge line or see-through.
        const solidBar = [
            `height: ${height}px;`,
            'margin: 0;',
            'border-radius: 0;',
            'border: 0 solid transparent;',
        ];
        // Its colour: the tint, or the colour of the window under the bar
        // ("match the window"), so the bar and, say, Chrome's tab strip look
        // like one piece. Text turns dark on light windows.
        const matchWindow = smartSolid && showGlass && s.get_string('solid-color') === 'window';
        this._syncColorMatch(matchWindow);
        const matched = matchWindow ? this._matchColor : null;
        const solidGlass = [
            `background-color: ${rgba(matched ?? tint, 1)} !important;`,
            'border-color: transparent !important;',
            'box-shadow: none !important;',
        ];
        if (gradient && !matched) {
            solidGlass.push(`background-gradient-start: ${rgba(tint, 1)} !important;`);
            solidGlass.push(`background-gradient-end: ${rgba(tint2, 1)} !important;`);
        } else if (gradient) {
            solidGlass.push('background-gradient-direction: none !important;');
        }
        // The solid bar is not see-through, so pick the text colour from its
        // own colour (unless you chose a text colour yourself).
        const solidFill = matched ?? (gradient ? tint.map((v, i) => (v + tint2[i]) / 2) : tint);
        const autoText = matched || s.get_string('text-color-mode') === 'auto';
        const solidDark = autoText && luminance(solidFill) > 0.6;
        const solidText = autoText ? (solidDark ? DARK_TEXT : '#ffffff') : null;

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

        // Solid while a window touches the bar (only if that is switched on).
        this._syncWindowWatch(smartSolid);
        const solid = smartSolid && this._solid;
        this._toggleClass(SOLID_CLASS, solid);
        const panelBox = Main.layoutManager.panelBox;
        if (backdrop && showGlass)
            panelBox.add_style_class_name(BACKDROP_CLASS);
        else
            panelBox.remove_style_class_name(BACKDROP_CLASS);

        // The details menu takes the bar's colour, a little lighter, never see-through.
        const avgTint = gradient ? tint.map((v, i) => (v + tint2[i]) / 2) : tint;
        const menuColor = textColor === DARK_TEXT || luminance(avgTint) > 0.6
            ? null // light glass: keep GNOME's own menu colours, so the text stays readable
            : rgba(avgTint.map(v => Math.round(v + (255 - v) * 0.07)), 0.98);

        const buttonShape = s.get_string('button-shape');
        const weightKey = s.get_string('text-weight');
        const css = this._buildStylesheet({
            bar,
            glass,
            solidBar,
            solidGlass,
            backdropColor: rgba(parseColor(s.get_string('backdrop-color'), [0, 0, 0, 1]), 1),
            barFont: sanitizeFont(s.get_string('bar-font')),
            menuColor,
            spacing: clamp(s.get_int('item-spacing'), 2, 24),
            buttonRadius: BUTTON_RADII[buttonShape] ?? 999,
            weight: WEIGHTS[weightKey] ?? null,
            textSize: clamp(s.get_int('text-size'), 70, 150),
            iconSize: clamp(s.get_int('icon-size'), 70, 150),
            hover: s.get_boolean('hover-highlight'),
            darkText,
            textColor,
            solidText,
            solidDark,
            itemStyle: s.get_string('item-style'),
            modernClock: s.get_boolean('modern-clock'),
            clockFont: sanitizeFont(s.get_string('clock-font')),
            clockSize: clamp(s.get_int('clock-size'), 70, 160),
        });
        this._applyStylesheet(css);

        // ---- Items on the bar ----
        const wsNumbers = s.get_boolean('workspace-numbers');
        this._setActivitiesHidden(s.get_boolean('hide-activities') || wsNumbers);
        this._placeClock(s.get_string('clock-position'));
        this._setCustomClock(s.get_string('clock-format').trim());
        this._syncWidgets();
        this._syncIslands(s.get_string('item-style') === 'islands');
        this._markSystemIcons(true);

        // ---- Blur: our own, or leave it to Blur my Shell, or none ----
        // Not needed when the bar is solid, or when black fills the space
        // behind it (there is nothing to blur).
        const useOwnBlur = showGlass && strength > 0 && !solid && !(backdrop && showGlass) &&
            (mode === 'own' || (mode === 'auto' && !this._blurMyShellBlursPanel()));
        if (useOwnBlur)
            this._ensureBlur(strength);
        else
            this._removeBlur();
    }

    // ---- Solid while a window touches the bar ------------------------------
    //
    // A window "touches" the bar when its top edge is inside the space the
    // floating bar takes (always true for maximised and top-snapped windows).
    // The test uses the floating size even while the bar is solid, so the
    // bar does not flip back and forth when its gaps close.

    _syncWindowWatch(on) {
        if (on && !this._winWatch)
            this._startWindowWatch();
        else if (!on && this._winWatch)
            this._stopWindowWatch();
        else if (on)
            this._queueSolidCheck(); // the bar's size may have changed
    }

    _startWindowWatch() {
        const queue = () => this._queueSolidCheck();
        this._winWatch = {windows: new Map(), signals: []};
        const add = (obj, signal, fn) => this._winWatch.signals.push([obj, obj.connect(signal, fn)]);
        add(global.display, 'window-created', (_d, win) => {
            this._watchWindow(win);
            queue();
        });
        add(global.workspace_manager, 'active-workspace-changed', queue);
        add(Main.layoutManager, 'monitors-changed', queue);
        for (const actor of global.get_window_actors())
            this._watchWindow(actor.meta_window);
        this._solid = this._windowTouchesBar();
    }

    _stopWindowWatch() {
        if (this._solidCheckId) {
            GLib.source_remove(this._solidCheckId);
            this._solidCheckId = 0;
        }
        if (!this._winWatch)
            return;
        for (const [obj, id] of this._winWatch.signals)
            obj.disconnect(id);
        for (const [win, ids] of this._winWatch.windows) {
            for (const id of ids)
                win.disconnect(id);
        }
        this._winWatch = null;
        this._solid = false;
    }

    _watchWindow(win) {
        if (!win || !this._winWatch || this._winWatch.windows.has(win))
            return;
        const queue = () => this._queueSolidCheck();
        const ids = [
            win.connect('position-changed', queue),
            win.connect('size-changed', queue),
            win.connect('workspace-changed', queue),
            win.connect('notify::minimized', queue),
            win.connect('notify::fullscreen', queue),
            win.connect('unmanaged', () => {
                const list = this._winWatch?.windows.get(win);
                if (list) {
                    for (const id of list)
                        win.disconnect(id);
                    this._winWatch.windows.delete(win);
                }
                queue();
            }),
        ];
        this._winWatch.windows.set(win, ids);
    }

    _queueSolidCheck() {
        if (this._solidCheckId || !this._winWatch)
            return;
        this._solidCheckId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SOLID_CHECK_DELAY_MS, () => {
            this._solidCheckId = 0;
            if (!this._winWatch)
                return GLib.SOURCE_REMOVE;
            const solid = this._windowTouchesBar();
            if (solid !== this._solid) {
                this._solid = solid;
                this._update();
            }
            // A window moved, resized, opened or closed: its colour may differ.
            if (solid)
                this._queueColorMatch();
            return GLib.SOURCE_REMOVE;
        });
    }

    _windowTouchesBar() {
        const s = this._settings;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!s || !monitor)
            return false;
        const scale = this._themeContext?.scale_factor ?? 1;
        const height = Math.max(20, s.get_int('bar-height'));
        const floating = s.get_boolean('floating');
        const barSpace = floating
            ? s.get_int('gap-top') + height + s.get_int('gap-bottom')
            : height;
        const limit = monitor.y + (barSpace + 4) * scale;
        const primary = Main.layoutManager.primaryIndex;
        const types = [Meta.WindowType.NORMAL, Meta.WindowType.DIALOG, Meta.WindowType.MODAL_DIALOG];
        const workspace = global.workspace_manager.get_active_workspace();
        for (const win of workspace.list_windows()) {
            if (!types.includes(win.get_window_type()) || !win.showing_on_its_workspace())
                continue;
            if (win.get_monitor() !== primary || win.is_skip_taskbar())
                continue;
            // The desktop icons window (Ubuntu's "Desktop Icons NG") is not a real window.
            if ((win.get_title() ?? '').startsWith('@!'))
                continue;
            const r = win.get_frame_rect();
            if (r.y < limit && r.y + r.height > limit && r.x < monitor.x + monitor.width && r.x + r.width > monitor.x)
                return true;
        }
        return false;
    }

    // ---- Match the colour of the window under the bar -----------------------
    //
    // While a window touches the bar, look at a row of pixels just below the
    // bar (the top of that window: Chrome's tab strip, an app's header bar)
    // and paint the solid bar in the colour most of them share. Looked at
    // again shortly after anything changes, and every two seconds while a
    // window touches the bar, so switching tabs, themes or windows follows.

    _syncColorMatch(on) {
        if (on === this._matchOn) {
            return;
        }
        this._matchOn = on;
        const panelBox = Main.layoutManager.panelBox;
        if (on) {
            this._matchFocusId = global.display.connect('notify::focus-window', () => this._queueColorMatch());
            // The bar coming back (say, slid down over a fullscreen app).
            this._matchShowId = panelBox.connect('notify::visible', () => {
                if (panelBox.visible)
                    this._queueColorMatch();
            });
            this._queueColorMatch();
            return;
        }
        if (this._matchFocusId) {
            global.display.disconnect(this._matchFocusId);
            this._matchFocusId = 0;
        }
        if (this._matchShowId) {
            panelBox.disconnect(this._matchShowId);
            this._matchShowId = 0;
        }
        for (const id of this._matchTimers)
            GLib.source_remove(id);
        this._matchTimers = [];
        if (this._matchPollId) {
            GLib.source_remove(this._matchPollId);
            this._matchPollId = 0;
        }
        this._matchColor = null;
    }

    /** Look again soon, and once more after GNOME's window animations. */
    _queueColorMatch() {
        if (!this._matchOn)
            return;
        for (const id of this._matchTimers)
            GLib.source_remove(id);
        this._matchTimers = MATCH_DELAYS_MS.map(delay => {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                this._matchTimers = this._matchTimers.filter(t => t !== id);
                this._matchWindowColor();
                return GLib.SOURCE_REMOVE;
            });
            return id;
        });
        if (!this._matchPollId) {
            this._matchPollId = GLib.timeout_add(GLib.PRIORITY_LOW, MATCH_POLL_MS, () => {
                if (this._solid)
                    this._matchWindowColor();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    async _matchWindowColor() {
        if (!this._matchOn || !this._solid || !this._panel)
            return;
        if (this._matchBusy) {
            this._matchAgain = true;
            return;
        }
        // Something covers the row below the bar: a menu, the overview.
        if (Main.overview.visible || Main.panel.menuManager?.activeMenu)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        const panelBox = Main.layoutManager.panelBox;
        if (!monitor || !panelBox.visible)
            return;

        this._matchBusy = true;
        let color = null;
        try {
            const scale = this._themeContext?.scale_factor ?? 1;
            const [, boxY] = panelBox.get_transformed_position();
            const y = Math.round(boxY + panelBox.height + 2 * scale);
            const shot = new Shell.Screenshot();
            const samples = [];
            for (const fx of MATCH_XS)
                samples.push(await pickColor(shot, Math.round(monitor.x + monitor.width * fx), y));
            color = commonColor(samples);
        } catch (e) {
            console.log(`[Frosted Top Bar] Could not read the window colour: ${e}`);
        } finally {
            this._matchBusy = false;
        }
        if (!this._matchOn)
            return;
        // No clear answer (a busy picture, a window still sliding in): keep
        // the last colour rather than flashing back to the tint.
        if (color && !sameColor(color, this._matchColor)) {
            this._matchColor = color;
            this._update();
        }
        if (this._matchAgain) {
            this._matchAgain = false;
            this._matchWindowColor();
        }
    }

    // ---- Widgets: RAM, internet speed, coffee cup, workspace numbers --------

    _syncWidgets() {
        const s = this._settings;
        const want = {
            ram: s.get_boolean('show-ram'),
            net: s.get_boolean('show-net'),
            cup: s.get_boolean('show-keep-awake'),
            ws: s.get_boolean('workspace-numbers'),
        };
        if ((want.ram || want.net) && !this._stats)
            this._stats = new SystemStats();

        // Right side, in this order, before everything else there:
        // RAM, internet speed, coffee cup.
        const make = {
            ram: () => new RamButton(this._stats, this._keepAwake),
            net: () => new NetSpeed(this._stats),
            cup: () => new CupButton(this._keepAwake),
            ws: () => new WorkspaceNumbers(),
        };
        for (const key of ['ram', 'net', 'cup', 'ws']) {
            if (want[key] && !this._widgets[key]) {
                const widget = make[key]();
                this._widgets[key] = widget;
                widget.connect('destroy', () => {
                    if (this._widgets[key] === widget)
                        delete this._widgets[key];
                });
                if (key === 'ws') {
                    Main.panel.addToStatusArea(`frosted-top-bar-${key}`, widget, 0, 'left');
                } else {
                    const order = ['ram', 'net', 'cup'];
                    const before = order.slice(0, order.indexOf(key)).filter(k => this._widgets[k]).length;
                    Main.panel.addToStatusArea(`frosted-top-bar-${key}`, widget, before, 'right');
                }
            } else if (!want[key] && this._widgets[key]) {
                this._widgets[key].destroy();
                delete this._widgets[key];
            }
        }
        this._widgets.ram?.setStyle(s.get_string('ram-style'));
        this._widgets.net?.setStyle(s.get_string('net-style'));

        if (!want.ram && !want.net && this._stats) {
            this._stats.destroy();
            this._stats = null;
        }
    }

    _destroyWidgets() {
        for (const key of Object.keys(this._widgets ?? {}))
            this._widgets[key]?.destroy();
        this._widgets = {};
        this._stats?.destroy();
        this._stats = null;
    }

    /** Mark the sides of the bar that have something on them as glass islands. */
    _syncIslands(on) {
        for (const box of [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox]) {
            if (!box)
                continue;
            if (on && box.get_children().some(c => c.visible))
                box.add_style_class_name(ISLAND_CLASS);
            else
                box.remove_style_class_name(ISLAND_CLASS);
        }
    }

    /** A class on the system icons' button, so the stylesheet can find it. */
    _markSystemIcons(on) {
        const qs = Main.panel.statusArea?.quickSettings;
        if (!qs)
            return;
        if (on)
            qs.add_style_class_name(QS_CLASS);
        else
            qs.remove_style_class_name(QS_CLASS);
    }

    _toggleClass(name, on) {
        if (on)
            this._panel.add_style_class_name(name);
        else
            this._panel.remove_style_class_name(name);
    }
}
