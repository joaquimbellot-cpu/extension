// Lock screen look for Frosted Top Bar.
//
// GNOME draws the lock screen background as your wallpaper with a strong
// blur and a 35% darkening (Blur my Shell swaps in its own blur when its
// "Lock screen" option is on). This module takes over that background while
// "Change the lock screen" is on, so the wallpaper can be clear, lightly
// blurred, darker, or tinted with a colour.
//
// How: the unlock dialog is created fresh every time the screen locks, by
// ScreenShield._ensureUnlockDialog(). Right after that we give the new dialog
// its own _createBackground / _updateBackgroundEffects / _updateBackgrounds
// methods. Those live on the dialog object itself, so they win over whatever
// is on the UnlockDialog prototype (GNOME's own code, or Blur my Shell's
// patch), whichever extension loaded first. Turning the option off removes
// them again and rebuilds the background the normal way.
//
// Your open windows are never shown: only the wallpaper changes.

import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';

const KEYS = [
    'lockscreen-custom',
    'lockscreen-blur',
    'lockscreen-blur-strength',
    'lockscreen-darkness',
    'lockscreen-tint-color',
    'lockscreen-tint',
];
const OVERRIDDEN = ['_createBackground', '_updateBackgroundEffects', '_updateBackgrounds'];
const BLUR_NAME = 'blur'; // the name GNOME gives the lock screen blur effect
const SHADE_NAME = 'frosted-top-bar-lockscreen-shade';

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

/** Parse "#rrggbb" or "rgb(a)(...)" into [r, g, b]. */
function parseRgb(str, fallback = [0, 0, 0]) {
    const s = (str || '').trim();
    let m = /^#?([0-9a-f]{6})$/i.exec(s);
    if (m) {
        const n = parseInt(m[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s);
    if (m)
        return [m[1], m[2], m[3]].map(v => clamp(Math.round(Number(v)), 0, 255));
    return fallback;
}

export class LockScreenLook {
    constructor(settings) {
        this._settings = settings;
        this._shield = null;
        this._ensureWrapper = null;
        this._ensureOrig = null;
        this._ensureHadOwn = false;
        this._dialog = null;
        this._dialogDestroyId = 0;
        this._settingsIds = [];
    }

    enable() {
        this._shield = Main.screenShield ?? null;
        if (!this._shield || typeof this._shield._ensureUnlockDialog !== 'function') {
            console.log('[Frosted Top Bar] No lock screen found, lock screen settings are not used.');
            this._shield = null;
            return;
        }

        // Hook the moment a new lock screen is created.
        const shield = this._shield;
        const orig = shield._ensureUnlockDialog;
        const wrapper = function (...args) {
            const result = orig.apply(this, args);
            // Never let a problem here get in the way of locking the screen.
            try {
                wrapper._look?._sync();
            } catch (e) {
                console.error(`[Frosted Top Bar] Lock screen look failed: ${e}`);
            }
            return result;
        };
        wrapper._look = this;
        this._ensureHadOwn = Object.prototype.hasOwnProperty.call(shield, '_ensureUnlockDialog');
        this._ensureOrig = orig;
        this._ensureWrapper = wrapper;
        shield._ensureUnlockDialog = wrapper;

        this._settingsIds = KEYS.map(k => this._settings.connect(`changed::${k}`, () => this._sync()));
        this._sync();
    }

    disable() {
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];

        if (this._dialog)
            this._release(this._dialog);

        if (this._ensureWrapper) {
            this._ensureWrapper._look = null; // stays harmless if someone wrapped it after us
            if (this._shield._ensureUnlockDialog === this._ensureWrapper) {
                if (this._ensureHadOwn)
                    this._shield._ensureUnlockDialog = this._ensureOrig;
                else
                    delete this._shield._ensureUnlockDialog;
            }
        }
        this._ensureWrapper = null;
        this._ensureOrig = null;
        this._shield = null;
        this._settings = null;
    }

    // ---- Taking over the lock screen background --------------------------

    _sync() {
        if (!this._shield || !this._settings)
            return;
        const current = this._shield._dialog ?? null;
        const want = this._settings.get_boolean('lockscreen-custom') && this._canHandle(current)
            ? current : null;

        if (this._dialog && this._dialog !== want)
            this._release(this._dialog);
        if (want && this._dialog !== want)
            this._takeOver(want);
        else if (want)
            this._applyAll(want);
    }

    /** Only touch dialogs that look like GNOME's own UnlockDialog (45 to 51). */
    _canHandle(dialog) {
        return !!dialog && !!dialog._backgroundGroup && Array.isArray(dialog._bgManagers) &&
            typeof dialog._updateBackgrounds === 'function';
    }

    _takeOver(dialog) {
        const look = this;
        const guard = fn => function (...args) {
            try {
                fn(this, ...args);
            } catch (e) {
                // Something unexpected: give the dialog back to GNOME, so the
                // lock screen still shows its normal background.
                console.error(`[Frosted Top Bar] Lock screen look failed, using the normal one: ${e}`);
                if (look._dialog === this)
                    look._release(this);
            }
        };
        dialog._createBackground = guard((d, monitorIndex) => look._createBackground(d, monitorIndex));
        dialog._updateBackgroundEffects = guard(d => look._applyAll(d));
        dialog._updateBackgrounds = guard(d => look._rebuild(d));
        this._dialog = dialog;
        this._dialogDestroyId = dialog.connect('destroy', () => {
            this._dialog = null;
            this._dialogDestroyId = 0;
        });
        dialog._updateBackgrounds();
    }

    _release(dialog) {
        if (this._dialogDestroyId) {
            dialog.disconnect(this._dialogDestroyId);
            this._dialogDestroyId = 0;
        }
        this._dialog = null;
        for (const name of OVERRIDDEN)
            delete dialog[name];
        // Rebuild it the normal way (GNOME's blur, or Blur my Shell's).
        try {
            dialog._updateBackgrounds();
        } catch (e) {
            console.error(`[Frosted Top Bar] Could not restore the lock screen: ${e}`);
        }
    }

    _rebuild(dialog) {
        for (const manager of dialog._bgManagers)
            manager.destroy();
        dialog._bgManagers = [];
        dialog._backgroundGroup.destroy_all_children();

        for (let i = 0; i < Main.layoutManager.monitors.length; i++)
            this._createBackground(dialog, i);
        this._applyAll(dialog);
    }

    /** Same as GNOME's own, plus a shade layer on top for darkness and tint. */
    _createBackground(dialog, monitorIndex) {
        const monitor = Main.layoutManager.monitors[monitorIndex];
        if (!monitor)
            return;
        const geometry = {
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height: monitor.height,
        };

        const widget = new St.Widget({
            style_class: 'screen-shield-background',
            ...geometry,
            effect: new Shell.BlurEffect({name: BLUR_NAME}),
        });
        const bgManager = new Background.BackgroundManager({
            container: widget,
            monitorIndex,
            controlPosition: false,
        });
        dialog._bgManagers.push(bgManager);
        dialog._backgroundGroup.add_child(widget);

        const shade = new St.Widget({name: SHADE_NAME, reactive: false, ...geometry});
        dialog._backgroundGroup.add_child(shade);

        // Apply the look right away, in case whoever called us does not
        // call _updateBackgroundEffects afterwards.
        const look = this._look();
        this._applyBlur(widget, look);
        this._applyShade(shade, look);
    }

    // ---- The look ---------------------------------------------------------

    _look() {
        const s = this._settings;
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;

        // Darkness and tint add up to one see-through colour layer:
        // first a black layer (darkness), then a coloured one (tint).
        const dark = clamp(s.get_int('lockscreen-darkness'), 0, 100) / 100;
        const tint = clamp(s.get_int('lockscreen-tint'), 0, 100) / 100;
        const color = parseRgb(s.get_string('lockscreen-tint-color'));
        const alpha = 1 - (1 - dark) * (1 - tint);
        const rgb = alpha > 0 ? color.map(c => clamp(Math.round(c * tint / alpha), 0, 255)) : [0, 0, 0];

        return {
            blur: s.get_boolean('lockscreen-blur'),
            strength: clamp(s.get_int('lockscreen-blur-strength'), 0, 100) * scale,
            shade: alpha > 0.001 ? `rgba(${rgb.join(', ')}, ${alpha.toFixed(3)})` : null,
        };
    }

    _applyAll(dialog) {
        const look = this._look();
        for (const child of dialog._backgroundGroup.get_children()) {
            if (child.name === SHADE_NAME)
                this._applyShade(child, look);
            else
                this._applyBlur(child, look);
        }
    }

    _applyBlur(widget, look) {
        const effect = widget.get_effect(BLUR_NAME);
        if (!effect)
            return;
        const on = look.blur && look.strength > 0;
        effect.enabled = on;
        if (!on)
            return;
        effect.brightness = 1.0; // darkness is drawn by the shade layer
        // GNOME 46+ uses "radius", GNOME 45 uses "sigma" (half of it).
        if ('radius' in effect)
            effect.radius = look.strength;
        else
            effect.sigma = Math.max(1, look.strength / 2);
    }

    _applyShade(shade, look) {
        shade.visible = look.shade !== null;
        shade.set_style(look.shade ? `background-color: ${look.shade};` : null);
    }
}
