// Settings window for Frosted Top Bar (GNOME 45+).
//
// Six tabs: Look, Layout, Widgets, Text & clock, Lock screen, Help.
// Every control writes straight to GSettings, and the extension restyles the
// bar (and the next lock screen) right away, so there is no "Save" button.

import Adw from 'gi://Adw';
import Cairo from 'cairo';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const UUID = 'frosted-top-bar@hunch8';

// Keys a quick theme sets. Anything a theme does not mention goes back to its
// default, so every theme looks the same each time you pick it.
const LOOK_KEYS = [
    'tint-color', 'transparency', 'gradient', 'gradient-color', 'gradient-direction',
    'blur-strength', 'border-width', 'border-color', 'shadow', 'shadow-size',
    'shadow-opacity', 'floating', 'gap-top', 'gap-sides', 'gap-bottom',
    'corner-radius', 'round-top', 'round-bottom', 'bar-height', 'bar-padding',
    'text-color-mode', 'text-color', 'button-shape', 'backdrop', 'solid-color',
];

// The look before version 6 (a full-width midnight bar), which the older
// themes start from.
const CLASSIC = {
    'tint-color': '#1a1b26', 'transparency': 40, 'border-width': 0,
    'border-color': 'rgba(255,255,255,0.12)', 'floating': false, 'gap-sides': 8,
    'gap-bottom': 0, 'bar-height': 32, 'bar-padding': 8, 'backdrop': false,
};

// Version 6's look: a plum pill floating on a black strip.
const PLUM_PILL = {
    'tint-color': '#3d1336', 'transparency': 15, 'border-width': 1, 'floating': true,
    'backdrop': true, 'bar-height': 28, 'bar-padding': 4, 'button-shape': 'pill',
    'solid-color': 'tint',
};

const PRESETS = [
    {
        name: 'Clean glass',
        description: 'The default, like a Mac: clear glass, and the colour of the window under it when one fills the screen',
        values: {},
    },
    {
        name: 'Plum pill',
        description: 'A plum pill on a black strip, solid plum when a window fills the screen',
        values: {...PLUM_PILL},
    },
    {
        name: 'Midnight glass',
        description: 'Dark frosted glass across the whole top of the screen',
        values: {...CLASSIC},
    },
    {
        name: 'Floating glass',
        description: 'Dark frosted glass floating below the screen edge, with the wallpaper around it',
        values: {...CLASSIC, 'floating': true, 'shadow': true, 'border-width': 1, 'bar-height': 34},
    },
    {
        name: 'Frosted white',
        description: 'Bright frosted glass with dark text',
        values: {
            ...CLASSIC, 'tint-color': '#f4f4f7', 'transparency': 28,
            'border-color': 'rgba(255,255,255,0.55)', 'text-color-mode': 'dark',
        },
    },
    {
        name: 'Crystal clear',
        description: 'Almost invisible glass with a thin outline',
        values: {
            ...CLASSIC, 'tint-color': '#ffffff', 'transparency': 90, 'blur-strength': 45,
            'border-color': 'rgba(255,255,255,0.35)', 'shadow': false,
            'text-color-mode': 'light',
        },
    },
    {
        name: 'Ocean',
        description: 'Deep blue fading into teal',
        values: {
            ...CLASSIC, 'tint-color': '#0f2b5b', 'gradient': true, 'gradient-color': '#0f7c7c',
            'transparency': 22, 'border-color': 'rgba(120,220,255,0.25)',
        },
    },
    {
        name: 'Sunset',
        description: 'Plum fading into warm orange',
        values: {
            ...CLASSIC, 'tint-color': '#6b1d5c', 'gradient': true, 'gradient-color': '#d9622b',
            'transparency': 18, 'border-color': 'rgba(255,200,150,0.25)',
            'text-color-mode': 'light',
        },
    },
    {
        name: 'Mint',
        description: 'Soft pastel green with dark text',
        values: {
            ...CLASSIC, 'tint-color': '#cdeee0', 'transparency': 20,
            'border-color': 'rgba(255,255,255,0.5)', 'text-color-mode': 'dark',
        },
    },
    {
        name: 'Floating island',
        description: 'A shorter, pill-shaped bar floating in the middle',
        values: {
            ...CLASSIC, 'floating': true, 'shadow': true, 'border-width': 1, 'gap-top': 8, 'gap-sides': 140,
            'corner-radius': 40, 'bar-height': 36, 'bar-padding': 14, 'shadow-size': 18, 'shadow-opacity': 45,
        },
    },
    {
        name: 'Classic solid',
        description: 'Solid black, full width, square: like normal Ubuntu',
        values: {
            ...CLASSIC, 'tint-color': '#000000', 'transparency': 0, 'blur-strength': 0,
            'floating': false, 'corner-radius': 0, 'border-width': 0,
            'shadow': false, 'bar-height': 32, 'bar-padding': 0,
        },
    },
];

// Quick looks for the lock screen. Keys not listed keep their current value.
const LOCK_KEYS = [
    'lockscreen-blur', 'lockscreen-blur-strength', 'lockscreen-darkness',
    'lockscreen-tint-color', 'lockscreen-tint',
];

const LOCK_PRESETS = [
    {
        name: 'Clear',
        description: 'Sharp wallpaper, a little darker so the clock is easy to read',
        values: {'lockscreen-blur': false, 'lockscreen-darkness': 15, 'lockscreen-tint': 0},
    },
    {
        name: 'Crystal',
        description: 'Exactly your wallpaper, nothing added',
        values: {'lockscreen-blur': false, 'lockscreen-darkness': 0, 'lockscreen-tint': 0},
    },
    {
        name: 'Soft frost',
        description: 'A light blur',
        values: {
            'lockscreen-blur': true, 'lockscreen-blur-strength': 20,
            'lockscreen-darkness': 20, 'lockscreen-tint': 0,
        },
    },
    {
        name: 'Night',
        description: 'Clear, with a deep blue tint',
        values: {
            'lockscreen-blur': false, 'lockscreen-darkness': 10,
            'lockscreen-tint-color': '#0f2b5b', 'lockscreen-tint': 40,
        },
    },
    {
        name: 'GNOME default',
        description: 'Strong blur and darker, like normal Ubuntu',
        values: {
            'lockscreen-blur': true, 'lockscreen-blur-strength': 90,
            'lockscreen-darkness': 35, 'lockscreen-tint': 0,
        },
    },
];

/** Read the lock screen look from settings, or from a quick look's values. */
function lockLook(settings, values = {}) {
    const get = (key, kind) => key in values ? values[key]
        : kind === 'b' ? settings.get_boolean(key)
            : kind === 'i' ? settings.get_int(key) : settings.get_string(key);
    return {
        blur: get('lockscreen-blur', 'b'),
        strength: get('lockscreen-blur-strength', 'i'),
        darkness: get('lockscreen-darkness', 'i'),
        tintColor: get('lockscreen-tint-color', 's'),
        tint: get('lockscreen-tint', 'i'),
    };
}

/** Width of the screen, to scale the blur in the small pictures. */
function screenWidth() {
    try {
        const monitors = Gdk.Display.get_default()?.get_monitors();
        const monitor = monitors?.get_n_items() ? monitors.get_item(0) : null;
        const w = monitor?.get_geometry().width;
        if (w > 0)
            return w;
    } catch (_e) {
        // fall through
    }
    return 1920;
}

/**
 * A small picture of the lock screen: your wallpaper, blurred (or not),
 * darkened and tinted the same way the extension does it, with the clock.
 */
const LockPreview = GObject.registerClass(
class FrostedTopBarLockPreview extends Gtk.Widget {
    _init(width, height, bigClock) {
        super._init({halign: Gtk.Align.CENTER, overflow: Gtk.Overflow.HIDDEN});
        this._w = width;
        this._h = height;
        this._bigClock = bigClock;
        this._texture = null;
        this._look = null;
        this._clock24 = true;
    }

    setTexture(texture) {
        this._texture = texture;
        this.queue_draw();
    }

    setLook(look) {
        this._look = look;
        this.queue_draw();
    }

    setClock24(on) {
        this._clock24 = on;
        this.queue_draw();
    }

    vfunc_measure(orientation, _forSize) {
        const n = orientation === Gtk.Orientation.HORIZONTAL ? this._w : this._h;
        return [n, n, -1, -1];
    }

    vfunc_snapshot(snapshot) {
        const w = this.get_width();
        const h = this.get_height();
        const look = this._look;
        if (!look || w <= 0 || h <= 0)
            return;
        const full = new Graphene.Rect().init(0, 0, w, h);
        const corners = new Gsk.RoundedRect().init_from_rect(full, this._bigClock ? 12 : 8);
        snapshot.push_rounded_clip(corners);

        // Wallpaper, blurred like the real lock screen (scaled down to this size).
        const radius = look.blur ? look.strength * w / screenWidth() : 0;
        if (radius > 0.3)
            snapshot.push_blur(radius);
        const pad = Math.ceil(radius * 1.5);
        const area = new Graphene.Rect().init(-pad, -pad, w + 2 * pad, h + 2 * pad);
        if (this._texture) {
            // Cover the whole area, like a wallpaper does.
            const tw = this._texture.get_width();
            const th = this._texture.get_height();
            const k = Math.max(area.get_width() / tw, area.get_height() / th);
            const dw = tw * k, dh = th * k;
            snapshot.append_texture(this._texture, new Graphene.Rect().init(
                area.get_x() + (area.get_width() - dw) / 2,
                area.get_y() + (area.get_height() - dh) / 2, dw, dh));
        } else {
            const cr = snapshot.append_cairo(area);
            drawFallbackWallpaper(cr, area.get_x(), area.get_y(), area.get_width(), area.get_height());
            cr.$dispose();
        }
        if (radius > 0.3)
            snapshot.pop();

        // Darkness and tint, mixed into one layer like the extension does.
        const dark = look.darkness / 100;
        const tint = look.tint / 100;
        const alpha = 1 - (1 - dark) * (1 - tint);
        if (alpha > 0.001) {
            const c = parseRgba(look.tintColor);
            const shade = new Gdk.RGBA();
            shade.red = c.red * tint / alpha;
            shade.green = c.green * tint / alpha;
            shade.blue = c.blue * tint / alpha;
            shade.alpha = alpha;
            snapshot.append_color(shade, full);
        }

        // The clock: big time, with the date under it, like GNOME's lock screen.
        const now = GLib.DateTime.new_now_local();
        const time = now.format(this._clock24 ? '%H:%M' : '%-I:%M') ?? '';
        const date = now.format('%A %-d %B') ?? '';
        const timeSize = Math.round(h * (this._bigClock ? 0.2 : 0.24));
        const dateSize = Math.max(6, Math.round(timeSize * 0.3));
        const drawText = (text, px, weight, y) => {
            const layout = this.create_pango_layout(text);
            const font = Pango.FontDescription.from_string('Sans');
            font.set_absolute_size(px * Pango.SCALE);
            font.set_weight(weight);
            layout.set_font_description(font);
            const [, logical] = layout.get_pixel_extents();
            const x = (w - logical.width) / 2;
            for (const [dx, dy, color] of [[0, 1, 'rgba(0,0,0,0.35)'], [0, 0, 'white']]) {
                snapshot.save();
                snapshot.translate(new Graphene.Point({x: x + dx, y: y + dy}));
                snapshot.append_layout(layout, parseRgba(color));
                snapshot.restore();
            }
            return logical.height;
        };
        const timeHeight = drawText(time, timeSize, Pango.Weight.LIGHT, h * 0.26);
        if (this._bigClock)
            drawText(date, dateSize, Pango.Weight.NORMAL, h * 0.26 + timeHeight);

        snapshot.pop();
    }
});

/** Used when the wallpaper cannot be loaded (a slideshow, or a plain colour). */
function drawFallbackWallpaper(cr, x, y, w, h) {
    const g = new Cairo.LinearGradient(x, y, x + w, y + h);
    g.addColorStopRGB(0, 0.47, 0.16, 0.36);
    g.addColorStopRGB(1, 0.91, 0.33, 0.13);
    cr.rectangle(x, y, w, h);
    cr.setSource(g);
    cr.fill();
    // A few shapes, so you can see the blur.
    const shapes = [[0.25, 0.65, 0.18, [1, 0.8, 0.4]], [0.7, 0.4, 0.22, [0.3, 0.1, 0.35]], [0.85, 0.85, 0.12, [1, 1, 1]]];
    for (const [cx, cy, r, [red, green, blue]] of shapes) {
        cr.setSourceRGBA(red, green, blue, 0.75);
        cr.arc(x + cx * w, y + cy * h, r * Math.min(w, h), 0, 2 * Math.PI);
        cr.fill();
    }
}

// Clock text examples: [label, format]. '' = GNOME's clock, null = "custom".
const CLOCK_LAYOUTS = [
    ['GNOME default clock', ''],
    [null, '%H:%M'],
    [null, '%-I:%M %p'],
    [null, '%a %H:%M'],
    [null, '%a %-d %b  %H:%M'],
    [null, '%A %-d %B · %H:%M'],
    [null, '%d/%m/%Y  %H:%M'],
    [null, '%H:%M:%S'],
    ['Custom (type your own below)', null],
];

const FORMAT_CODES = [
    ['%H', 'Hour, 24-hour clock (00 to 23)'],
    ['%-I', 'Hour, 12-hour clock (1 to 12)'],
    ['%M', 'Minutes'],
    ['%S', 'Seconds'],
    ['%p', 'AM or PM'],
    ['%a', 'Short day name (Sat)'],
    ['%A', 'Full day name (Saturday)'],
    ['%-d', 'Day of the month (1 to 31)'],
    ['%b', 'Short month name (Dec)'],
    ['%B', 'Full month name (December)'],
    ['%m', 'Month number (01 to 12)'],
    ['%Y', 'Year (2026)'],
];

function formatNow(format) {
    try {
        return GLib.DateTime.new_now_local().format(format);
    } catch (_e) {
        return null;
    }
}

function parseRgba(str, fallback = '#000000') {
    const c = new Gdk.RGBA();
    if (!c.parse(str || ''))
        c.parse(fallback);
    return c;
}

function luminance(c) {
    return 0.2126 * c.red + 0.7152 * c.green + 0.0722 * c.blue;
}

function roundedRect(cr, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

/** Draw a tiny picture of a quick theme: a wallpaper with the bar on top. */
function drawPreset(cr, w, h, v) {
    const wall = new Cairo.LinearGradient(0, 0, w, h);
    wall.addColorStopRGB(0, 0.29, 0.44, 0.65);
    wall.addColorStopRGB(1, 0.78, 0.45, 0.53);
    roundedRect(cr, 0, 0, w, h, 8);
    cr.setSource(wall);
    cr.fill();

    const k = 0.42;
    const floating = v['floating'];
    const top = floating ? Math.max(2, v['gap-top'] * k) : 0;
    const side = floating ? Math.min(w * 0.3, Math.max(2, v['gap-sides'] * k * 0.5)) : 0;
    const barH = v['bar-height'] * k;
    const barW = w - 2 * side;
    const r = floating ? Math.min(v['corner-radius'] * k, barH / 2) : 0;
    const alpha = 1 - v['transparency'] / 100;
    const tint = parseRgba(v['tint-color']);
    const tint2 = parseRgba(v['gradient-color']);

    // The strip behind a floating bar.
    if (floating && v['backdrop']) {
        const b = parseRgba(v['backdrop-color'] ?? '#000000');
        cr.save();
        roundedRect(cr, 0, 0, w, h, 8);
        cr.clip();
        cr.rectangle(0, 0, w, top + barH + Math.max(2, v['gap-bottom'] * k));
        cr.setSourceRGBA(b.red, b.green, b.blue, 1);
        cr.fill();
        cr.restore();
    }

    roundedRect(cr, side, top, barW, barH, r);
    if (v['gradient']) {
        const g = new Cairo.LinearGradient(side, 0, side + barW, 0);
        g.addColorStopRGBA(0, tint.red, tint.green, tint.blue, alpha);
        g.addColorStopRGBA(1, tint2.red, tint2.green, tint2.blue, alpha);
        cr.setSource(g);
    } else {
        cr.setSourceRGBA(tint.red, tint.green, tint.blue, alpha);
    }
    cr.fillPreserve();
    if (v['border-width'] > 0) {
        const b = parseRgba(v['border-color']);
        cr.setSourceRGBA(b.red, b.green, b.blue, Math.max(b.alpha, 0.2));
        cr.setLineWidth(1);
        cr.stroke();
    } else {
        cr.newPath();
    }

    // Text colour, worked out like the extension does.
    let ink = [1, 1, 1];
    const mode = v['text-color-mode'];
    if (mode === 'dark' || (mode === 'auto' && alpha >= 0.45 && luminance(tint) > 0.6)) {
        ink = [0.11, 0.11, 0.12];
    } else if (mode === 'custom') {
        const c = parseRgba(v['text-color'], '#ffffff');
        ink = [c.red, c.green, c.blue];
    }
    cr.setSourceRGBA(...ink, 0.95);
    const cy = top + barH / 2;
    const pad = Math.max(4, r * 0.6);
    roundedRect(cr, side + pad, cy - 1.5, 10, 3, 1.5);
    roundedRect(cr, w / 2 - 11, cy - 1.5, 22, 3, 1.5);
    for (let i = 0; i < 3; i++)
        roundedRect(cr, side + barW - pad - 3 - i * 6, cy - 1.5, 3, 3, 1.5);
    cr.fill();
}

function copyToClipboard(text) {
    const clipboard = Gdk.Display.get_default()?.get_clipboard();
    if (!clipboard)
        return;
    const bytes = new GLib.Bytes(new TextEncoder().encode(text));
    clipboard.set_content(Gdk.ContentProvider.new_for_bytes('text/plain;charset=utf-8', bytes));
}

export default class FrostedTopBarPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings; // keep alive while the window is open
        window.set_default_size(660, 800);
        window.set_search_enabled(true);

        // Disconnect our signal handlers when the window closes.
        const handlers = [];
        this._watch = (obj, signal, fn) => handlers.push([obj, obj.connect(signal, fn)]);
        window.connect('close-request', () => {
            for (const [obj, id] of handlers)
                obj.disconnect(id);
            handlers.length = 0;
            return false;
        });

        window.add(this._lookPage(settings));
        window.add(this._layoutPage(settings));
        window.add(this._widgetsPage(settings));
        window.add(this._textPage(settings));
        window.add(this._lockPage(settings));
        window.add(this._helpPage(settings));
    }

    // ======================================================================
    // Tab 1: Look
    // ======================================================================

    _lookPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Look',
            icon_name: 'preferences-desktop-appearance-symbolic',
        });

        // ---- Quick themes ----
        const themes = new Adw.PreferencesGroup({
            title: 'Quick themes',
            description: 'Click a theme to try it. You can fine-tune everything afterwards. ' +
                'Themes change the colours and shape, not your clock settings.',
        });
        const flow = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.NONE,
            homogeneous: true,
            min_children_per_line: 2,
            max_children_per_line: 4,
            column_spacing: 10,
            row_spacing: 10,
        });
        for (const preset of PRESETS)
            flow.append(this._presetButton(settings, preset));
        themes.add(flow);
        page.add(themes);

        // ---- Glass ----
        const glass = new Adw.PreferencesGroup({
            title: 'Glass',
            description: 'Colour and see-through look of the bar.',
        });
        page.add(glass);

        glass.add(this._colorRow(settings, 'tint-color', 'Tint colour', 'Colour of the glass', false));
        glass.add(this._scaleRow(settings, 'transparency', 'Transparency',
            '0 = solid, 100 = fully clear', 0, 100, '%'));

        const gradientRow = this._switchRow(settings, 'gradient', 'Two-colour gradient',
            'Blend the tint into a second colour');
        glass.add(gradientRow);
        const gradColor = this._colorRow(settings, 'gradient-color', 'Second colour',
            'Where the gradient ends', false);
        glass.add(gradColor);
        const gradDir = this._comboRow(settings, 'gradient-direction', 'Gradient direction', '',
            ['horizontal', 'vertical'], ['Left to right', 'Top to bottom']);
        glass.add(gradDir);
        this._sensitiveWhen(settings, [gradColor, gradDir], 'gradient', s => s.get_boolean('gradient'));

        const blurRow = this._comboRow(settings, 'blur-mode', 'Blur',
            'Who draws the frosted blur behind the bar',
            ['auto', 'own', 'off'],
            ['Automatic (use Blur my Shell if it blurs the bar)', 'Built-in blur', 'No blur (tint only)']);
        glass.add(blurRow);
        const strength = this._scaleRow(settings, 'blur-strength', 'Blur strength',
            'How blurry the glass is (built-in blur)', 0, 100, '');
        glass.add(strength);
        this._sensitiveWhen(settings, [strength], 'blur-mode', s => s.get_string('blur-mode') !== 'off');

        glass.add(this._switchRow(settings, 'keep-in-overview', 'Keep the glass in Activities',
            'Off: the bar turns clear in the Activities overview, like normal GNOME'));

        // ---- Border and shadow ----
        const edge = new Adw.PreferencesGroup({title: 'Border and shadow'});
        page.add(edge);

        edge.add(this._scaleRow(settings, 'border-width', 'Border thickness',
            '0 = no border', 0, 5, ' px'));
        const borderColor = this._colorRow(settings, 'border-color', 'Border colour',
            'Tip: a see-through white looks like a glass edge', true);
        edge.add(borderColor);
        this._sensitiveWhen(settings, [borderColor], 'border-width', s => s.get_int('border-width') > 0);

        edge.add(this._switchRow(settings, 'shadow', 'Shadow', 'A soft shadow under the bar (floating bar only)'));
        const shadowSize = this._scaleRow(settings, 'shadow-size', 'Shadow size', 'How far the shadow spreads', 0, 40, ' px');
        const shadowOpacity = this._scaleRow(settings, 'shadow-opacity', 'Shadow darkness', '', 0, 100, '%');
        edge.add(shadowSize);
        edge.add(shadowOpacity);
        this._sensitiveWhen(settings, [shadowSize, shadowOpacity], 'shadow', s => s.get_boolean('shadow'));

        return page;
    }

    _presetValues(settings, preset) {
        const v = {};
        for (const key of LOOK_KEYS)
            v[key] = key in preset.values ? preset.values[key] : settings.get_default_value(key).deepUnpack();
        return v;
    }

    _applyPreset(settings, preset) {
        this._saveAll(this._presetValues(settings, preset));
    }

    _presetPicture(settings, preset) {
        // Only for the little picture: the strip colour is not part of a theme.
        return {...this._presetValues(settings, preset), 'backdrop-color': settings.get_string('backdrop-color')};
    }

    /**
     * Save several settings in one go, so the bar restyles once.
     *
     * This uses its own short-lived settings object on purpose. Once delay()
     * is called on a settings object it stays in "save later" mode for good,
     * so calling it on the window's main settings object would stop every
     * later switch, slider and colour from being saved.
     *
     * @param {object} values - key: new value
     * @param {string[]} [resetKeys] - keys to put back to their default
     */
    _saveAll(values, resetKeys = []) {
        const batch = this.getSettings();
        batch.delay();
        for (const key of resetKeys)
            batch.reset(key);
        for (const [key, value] of Object.entries(values)) {
            const type = batch.settings_schema.get_key(key).get_value_type();
            batch.set_value(key, new GLib.Variant(type.dup_string(), value));
        }
        batch.apply();
    }

    _presetButton(settings, preset) {
        const v = this._presetPicture(settings, preset);
        const area = new Gtk.DrawingArea({content_width: 124, content_height: 44});
        area.set_draw_func((_a, cr, w, h) => {
            drawPreset(cr, w, h, v);
            cr.$dispose();
        });
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            margin_top: 6,
            margin_bottom: 6,
        });
        box.append(area);
        box.append(new Gtk.Label({label: preset.name}));
        const button = new Gtk.Button({child: box, tooltip_text: preset.description});
        button.connect('clicked', () => this._applyPreset(settings, preset));
        return button;
    }

    // ======================================================================
    // Tab 2: Layout
    // ======================================================================

    _layoutPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Layout',
            icon_name: 'view-grid-symbolic',
        });

        // ---- Floating and gaps ----
        const floatGroup = new Adw.PreferencesGroup({
            title: 'Floating and gaps',
            description: 'A floating bar keeps a small gap from the screen edges.',
        });
        page.add(floatGroup);
        floatGroup.add(this._switchRow(settings, 'floating', 'Floating bar',
            'Off: the bar touches the top and sides of the screen'));
        const gaps = [
            this._scaleRow(settings, 'gap-top', 'Gap above', 'Space between the screen top and the bar', 0, 40, ' px'),
            this._scaleRow(settings, 'gap-sides', 'Gap at the sides', 'Bigger = shorter bar, centred', 0, 300, ' px'),
            this._scaleRow(settings, 'gap-bottom', 'Gap below', 'Extra space between the bar and your windows', 0, 40, ' px'),
        ];
        gaps.forEach(r => floatGroup.add(r));
        const backdrop = this._switchRow(settings, 'backdrop', 'Black around the bar',
            'Fill the gaps around the floating bar with a colour, instead of the wallpaper');
        const backdropColor = this._colorRow(settings, 'backdrop-color', 'Colour around the bar',
            'Black by default', false);
        floatGroup.add(backdrop);
        floatGroup.add(backdropColor);
        this._sensitiveWhen(settings, [...gaps, backdrop], 'floating', s => s.get_boolean('floating'));
        const syncBackdrop = () => {
            backdropColor.sensitive = settings.get_boolean('floating') && settings.get_boolean('backdrop');
        };
        syncBackdrop();
        this._watch(settings, 'changed::floating', syncBackdrop);
        this._watch(settings, 'changed::backdrop', syncBackdrop);

        // ---- When a window fills the screen ----
        const solidGroup = new Adw.PreferencesGroup({
            title: 'When a window fills the screen',
            description: 'For example a maximised window, or one snapped to the top of the screen.',
        });
        page.add(solidGroup);
        solidGroup.add(this._switchRow(settings, 'smart-solid', 'Turn solid and close the gaps',
            'The bar becomes a solid strip along the top, so the window gets all the space'));
        const solidColor = this._comboRow(settings, 'solid-color', 'Solid colour',
            'Matching the window makes the bar and, say, Chrome\'s tabs look like one piece',
            ['window', 'tint'], ['Match the window', 'The bar\'s colour']);
        solidGroup.add(solidColor);
        this._sensitiveWhen(settings, [solidColor], 'smart-solid', s => s.get_boolean('smart-solid'));

        // ---- Shape and size ----
        const shape = new Adw.PreferencesGroup({
            title: 'Shape and size',
            description: 'Rounded corners are for the floating bar. A full-width bar is always square.',
        });
        page.add(shape);
        const rounding = [
            this._scaleRow(settings, 'corner-radius', 'Roundness', 'How round the corners are', 0, 40, ' px'),
            this._switchRow(settings, 'round-top', 'Round the top corners', ''),
            this._switchRow(settings, 'round-bottom', 'Round the bottom corners', ''),
        ];
        rounding.forEach(r => shape.add(r));
        this._sensitiveWhen(settings, rounding, 'floating', s => s.get_boolean('floating'));
        shape.add(this._scaleRow(settings, 'bar-height', 'Bar height', 'How tall the bar is', 20, 64, ' px'));
        shape.add(this._scaleRow(settings, 'bar-padding', 'Inner padding',
            'Space inside the bar at its left and right ends', 0, 40, ' px'));

        // ---- Items on the bar ----
        const items = new Adw.PreferencesGroup({
            title: 'Items on the bar',
            description: 'This also applies to icons from your other extensions, like a music player.',
        });
        page.add(items);
        items.add(this._comboRow(settings, 'item-style', 'Glass around the items',
            'Bubbles: each item in its own glass bubble. Islands: one bubble for each side and the clock',
            ['plain', 'bubbles', 'islands'], ['None', 'Glass bubbles', 'Glass islands']));
        items.add(this._scaleRow(settings, 'item-spacing', 'Space between items', '', 2, 24, ' px'));
        items.add(this._switchRow(settings, 'hover-highlight', 'Highlight on hover',
            'Show a soft highlight when the mouse is over an item'));
        items.add(this._comboRow(settings, 'button-shape', 'Highlight shape', '',
            ['pill', 'rounded', 'square'], ['Pill', 'Rounded', 'Square']));
        const hideActivities = this._switchRow(settings, 'hide-activities', 'Hide the Activities button',
            'You can still open Activities with the Super key');
        items.add(hideActivities);
        this._sensitiveWhen(settings, [hideActivities], 'workspace-numbers', s => !s.get_boolean('workspace-numbers'));
        items.add(this._comboRow(settings, 'fullscreen-mode', 'Fullscreen apps',
            'What the bar does when an app or video goes fullscreen. Like a Mac: it hides, and ' +
            'slides down when you push the pointer against the top of the screen',
            ['squeeze', 'reveal', 'overlay', 'hide'],
            ['Keep the bar, app fits below it', 'Like a Mac (slides in)',
                'Keep the bar on top of the app', 'Hide the bar (normal GNOME)']));
        items.add(this._comboRow(settings, 'clock-position', 'Clock position', 'Where the clock sits',
            ['left', 'center', 'right'], ['Left', 'Centre', 'Right']));

        return page;
    }

    // ======================================================================
    // Tab 3: Widgets
    // ======================================================================

    _widgetsPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Widgets',
            icon_name: 'view-app-grid-symbolic',
        });

        const stats = new Adw.PreferencesGroup({
            title: 'Computer',
            description: 'These sit on the right of the bar. The numbers are read from your ' +
                'own computer every two seconds and never sent anywhere.',
        });
        page.add(stats);
        stats.add(this._switchRow(settings, 'show-ram', 'RAM',
            'How full the memory is. Click it for your computer details: memory, processor, ' +
            'disk, temperature, internet and the apps using the most memory'));
        const ramStyle = this._comboRow(settings, 'ram-style', 'RAM looks like', '',
            ['ring', 'text'], ['A ring and the percentage', 'The words "RAM 62%"']);
        stats.add(ramStyle);
        this._sensitiveWhen(settings, [ramStyle], 'show-ram', s => s.get_boolean('show-ram'));

        stats.add(this._switchRow(settings, 'show-net', 'Internet speed',
            'How fast things are downloading and uploading right now'));
        const netStyle = this._comboRow(settings, 'net-style', 'Show', '',
            ['both', 'down'], ['Download and upload', 'Download only']);
        stats.add(netStyle);
        this._sensitiveWhen(settings, [netStyle], 'show-net', s => s.get_boolean('show-net'));

        const awake = new Adw.PreferencesGroup({title: 'Coffee cup'});
        page.add(awake);
        awake.add(this._switchRow(settings, 'show-keep-awake', 'Keep-awake cup',
            'Click the cup to stop the screen from dimming, locking or going to sleep ' +
            '(handy for films or long downloads). Click it again to stop. It turns off when you log out.'));

        const ws = new Adw.PreferencesGroup({title: 'Workspaces'});
        page.add(ws);
        ws.add(this._switchRow(settings, 'workspace-numbers', 'Workspace numbers',
            'Numbers in place of the Activities button. Click a number to go there; ' +
            'click the one you are on to open Activities. Scroll over them to move between workspaces.'));

        return page;
    }

    // ======================================================================
    // Tab 4: Text & clock
    // ======================================================================

    _textPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Text & clock',
            icon_name: 'preferences-system-time-symbolic',
        });

        // ---- Text and icons ----
        const text = new Adw.PreferencesGroup({title: 'Text and icons'});
        page.add(text);
        text.add(this._fontRow(settings, 'bar-font', 'Font', 'Pick a font for the bar'));
        text.add(this._comboRow(settings, 'text-color-mode', 'Text and icon colour',
            'Automatic picks dark text on light glass',
            ['auto', 'light', 'dark', 'custom'], ['Automatic', 'White', 'Dark', 'My own colour']));
        const custom = this._colorRow(settings, 'text-color', 'My own colour',
            'Used when the colour above is "My own colour"', true);
        text.add(custom);
        this._sensitiveWhen(settings, [custom], 'text-color-mode', s => s.get_string('text-color-mode') === 'custom');
        text.add(this._scaleRow(settings, 'text-size', 'Text size', '100% = normal', 70, 150, '%'));
        text.add(this._comboRow(settings, 'text-weight', 'Text weight', '',
            ['default', 'normal', 'medium', 'semibold', 'bold'],
            ['Theme default', 'Regular', 'Medium', 'Semi-bold', 'Bold']));
        text.add(this._scaleRow(settings, 'icon-size', 'Icon size', '100% = normal', 70, 150, '%'));

        // ---- Clock style ----
        const clock = new Adw.PreferencesGroup({title: 'Clock style'});
        page.add(clock);
        clock.add(this._switchRow(settings, 'modern-clock', 'Modern clock',
            'Semi-bold text with even-width digits, so it does not jiggle'));
        clock.add(this._fontRow(settings, 'clock-font', 'Clock font', 'Pick a font for the clock'));
        clock.add(this._scaleRow(settings, 'clock-size', 'Clock size',
            'Compared to the other text on the bar', 70, 160, '%'));

        // ---- GNOME's own clock settings ----
        const iface = this._interfaceSettings();
        if (iface) {
            const gnomeClock = new Adw.PreferencesGroup({
                title: 'What the clock shows',
                description: 'These are GNOME\'s own clock settings. They are used when ' +
                    '"Custom clock text" below is set to "GNOME default clock".',
            });
            page.add(gnomeClock);

            const has = k => iface.settings_schema.has_key(k);
            if (has('clock-format')) {
                const row = new Adw.SwitchRow({title: '24-hour clock', subtitle: 'Off: 2:05 PM style'});
                const sync = () => {
                    const on = iface.get_string('clock-format') === '24h';
                    if (row.active !== on)
                        row.active = on;
                };
                sync();
                this._watch(iface, 'changed::clock-format', sync);
                row.connect('notify::active', () => {
                    const v = row.active ? '24h' : '12h';
                    if (iface.get_string('clock-format') !== v)
                        iface.set_string('clock-format', v);
                });
                gnomeClock.add(row);
            }
            for (const [key, title] of [
                ['clock-show-weekday', 'Show the day of the week'],
                ['clock-show-date', 'Show the date'],
                ['clock-show-seconds', 'Show seconds'],
            ]) {
                if (!has(key))
                    continue;
                const row = new Adw.SwitchRow({title});
                iface.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
                gnomeClock.add(row);
            }
        }

        // ---- Custom clock text ----
        page.add(this._clockFormatGroup(settings));

        return page;
    }

    _interfaceSettings() {
        try {
            const source = Gio.SettingsSchemaSource.get_default();
            if (!source.lookup('org.gnome.desktop.interface', true))
                return null;
            return new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        } catch (_e) {
            return null;
        }
    }

    _fontRow(settings, key, title, dialogTitle) {
        const row = new Adw.ActionRow({title});
        const button = new Gtk.FontDialogButton({
            dialog: new Gtk.FontDialog({title: dialogTitle, modal: true}),
            level: Gtk.FontLevel.FAMILY,
            use_font: true,
            valign: Gtk.Align.CENTER,
        });
        const clear = new Gtk.Button({
            icon_name: 'edit-clear-symbolic',
            tooltip_text: 'Use the normal system font',
            valign: Gtk.Align.CENTER,
        });
        clear.add_css_class('flat');

        let syncing = false;
        const clockFont = key === 'clock-font';
        const sync = () => {
            const family = settings.get_string(key).trim();
            if (family)
                row.subtitle = {Nunito: 'Nunito, the rounded one', Inter: 'Inter, the clean Mac-like one'}[family] ?? family;
            else
                row.subtitle = clockFont ? 'Same as the rest of the bar' : 'System font';
            clear.sensitive = family !== '';
            // With no font of its own, show the one that is really used.
            let shown = family || (clockFont ? settings.get_string('bar-font').trim() : '');
            if (!shown) {
                const iface = this._interfaceSettings();
                shown = iface ? iface.get_string('font-name') : 'Sans';
            }
            syncing = true;
            button.font_desc = Pango.FontDescription.from_string(shown);
            syncing = false;
        };
        sync();
        this._watch(settings, `changed::${key}`, sync);
        if (clockFont)
            this._watch(settings, 'changed::bar-font', sync);
        button.connect('notify::font-desc', () => {
            if (syncing)
                return;
            const family = button.font_desc?.get_family() ?? '';
            if (family && family !== settings.get_string(key))
                settings.set_string(key, family);
        });
        clear.connect('clicked', () => settings.set_string(key, ''));

        row.add_suffix(button);
        row.add_suffix(clear);
        return row;
    }

    _clockFormatGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Custom clock text',
            description: 'Write your own clock text, or pick an example. ' +
                'Choose "GNOME default clock" to go back to normal.',
        });

        const customIndex = CLOCK_LAYOUTS.findIndex(([, f]) => f === null);
        const labels = CLOCK_LAYOUTS.map(([label, f]) => label ?? formatNow(f) ?? f);
        const examples = new Adw.ComboRow({
            title: 'Clock text',
            subtitle: 'Examples shown with today\'s date',
            model: Gtk.StringList.new(labels),
        });
        group.add(examples);

        const entry = new Adw.EntryRow({
            title: 'Format (press Enter to use it)',
            show_apply_button: true,
            text: settings.get_string('clock-format'),
        });
        group.add(entry);

        const preview = new Adw.ActionRow({title: 'Preview'});
        preview.add_css_class('property');
        group.add(preview);

        const updatePreview = () => {
            const f = entry.text.trim();
            if (!f) {
                preview.subtitle = 'GNOME default clock';
                return;
            }
            const out = formatNow(f);
            preview.subtitle = out === null || out === '' ? 'That format does not work, check the codes below' : out;
        };

        const sync = () => {
            const f = settings.get_string('clock-format');
            if (entry.text !== f)
                entry.text = f;
            let i = CLOCK_LAYOUTS.findIndex(([, lf]) => lf === f.trim());
            if (i < 0)
                i = customIndex;
            if (examples.selected !== i)
                examples.selected = i;
            updatePreview();
        };
        sync();
        this._watch(settings, 'changed::clock-format', sync);

        examples.connect('notify::selected', () => {
            const f = CLOCK_LAYOUTS[examples.selected]?.[1];
            if (f === null || f === undefined) {
                entry.grab_focus();
                return;
            }
            if (f !== settings.get_string('clock-format'))
                settings.set_string('clock-format', f);
        });
        entry.connect('changed', updatePreview);
        entry.connect('apply', () => settings.set_string('clock-format', entry.text.trim()));

        const codes = new Adw.ExpanderRow({
            title: 'Format codes',
            subtitle: 'Mix these with your own text, for example: %a %-d %b  %H:%M',
        });
        for (const [code, meaning] of FORMAT_CODES) {
            const r = new Adw.ActionRow({title: meaning});
            r.add_suffix(new Gtk.Label({label: code, selectable: true, css_classes: ['monospace']}));
            codes.add_row(r);
        }
        group.add(codes);

        return group;
    }

    // ======================================================================
    // Tab 5: Lock screen
    // ======================================================================

    _lockPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Lock screen',
            icon_name: 'system-lock-screen-symbolic',
        });

        const texture = this._wallpaperTexture();
        const iface = this._interfaceSettings();
        const clock24 = () => !iface || !iface.settings_schema.has_key('clock-format') ||
            iface.get_string('clock-format') === '24h';
        const previews = [];
        const makePreview = (w, h, big, values) => {
            const preview = new LockPreview(w, h, big);
            preview.setTexture(texture);
            preview.setClock24(clock24());
            preview.setLook(lockLook(settings, values));
            previews.push([preview, values]);
            return preview;
        };

        // ---- Preview and main switch ----
        const main = new Adw.PreferencesGroup({
            title: 'Lock screen',
            description: 'How your screen looks when it is locked. Only the wallpaper changes: ' +
                'your open windows always stay hidden. While this is on, it also wins over ' +
                'Blur my Shell\'s lock screen blur.',
        });
        page.add(main);
        const big = makePreview(400, 225, true, undefined);
        big.margin_top = 6;
        big.tooltip_text = 'A preview with your wallpaper. Use "Lock" below to see the real thing.';
        main.add(big);

        const onOff = new Adw.PreferencesGroup();
        page.add(onOff);
        onOff.add(this._switchRow(settings, 'lockscreen-custom', 'Change the lock screen',
            'Off: back to the normal blurred lock screen'));

        // ---- Quick looks ----
        const quick = new Adw.PreferencesGroup({
            title: 'Quick looks',
            description: 'Click one to try it, then fine-tune it below.',
        });
        page.add(quick);
        const flow = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.NONE,
            homogeneous: true,
            min_children_per_line: 2,
            max_children_per_line: 5,
            column_spacing: 10,
            row_spacing: 10,
        });
        for (const preset of LOCK_PRESETS) {
            const box = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                spacing: 6,
                margin_top: 6,
                margin_bottom: 6,
            });
            box.append(makePreview(112, 63, false, preset.values));
            box.append(new Gtk.Label({label: preset.name}));
            const button = new Gtk.Button({child: box, tooltip_text: preset.description});
            button.connect('clicked', () => {
                // Keys the quick look does not list keep their current value.
                this._saveAll({'lockscreen-custom': true, ...preset.values});
            });
            flow.append(button);
        }
        quick.add(flow);

        // ---- Fine-tune ----
        const bg = new Adw.PreferencesGroup({title: 'Background'});
        page.add(bg);
        bg.add(this._switchRow(settings, 'lockscreen-blur', 'Blur the wallpaper',
            'Off: your wallpaper stays sharp and clear'));
        const strength = this._scaleRow(settings, 'lockscreen-blur-strength', 'Blur strength',
            'The normal lock screen is about 90', 0, 100, '');
        bg.add(strength);
        bg.add(this._scaleRow(settings, 'lockscreen-darkness', 'Darkness',
            '0 = as bright as your wallpaper. A little keeps the clock easy to read.', 0, 100, '%'));
        bg.add(this._colorRow(settings, 'lockscreen-tint-color', 'Tint colour',
            'A colour laid over the wallpaper', false));
        bg.add(this._scaleRow(settings, 'lockscreen-tint', 'Tint strength', '0 = no tint', 0, 100, '%'));

        this._sensitiveWhen(settings, [strength], 'lockscreen-blur', s => s.get_boolean('lockscreen-blur'));
        const custom = s => s.get_boolean('lockscreen-custom');
        this._sensitiveWhen(settings, [quick, bg], 'lockscreen-custom', custom);

        // ---- Try it ----
        const tryIt = new Adw.PreferencesGroup({title: 'Try it'});
        page.add(tryIt);
        const lockRow = new Adw.ActionRow({
            title: 'Lock the screen now',
            subtitle: 'To see the real lock screen. Type your password to come back here.',
        });
        const lockBtn = new Gtk.Button({label: 'Lock', valign: Gtk.Align.CENTER});
        lockBtn.add_css_class('suggested-action');
        lockBtn.connect('clicked', () => this._lockScreenNow());
        lockRow.add_suffix(lockBtn);
        lockRow.activatable_widget = lockBtn;
        tryIt.add(lockRow);
        tryIt.add(new Adw.ActionRow({
            title: 'The login screen is not changed',
            subtitle: 'The screen where you pick your name after turning on the computer is drawn ' +
                'by the system before your extensions start, so it keeps its normal look.',
            subtitle_lines: 0,
        }));

        // Keep the pictures up to date.
        const refresh = () => {
            for (const [preview, values] of previews) {
                preview.setLook(lockLook(settings, values));
                preview.setClock24(clock24());
            }
        };
        for (const key of ['lockscreen-custom', ...LOCK_KEYS])
            this._watch(settings, `changed::${key}`, refresh);
        if (iface)
            this._watch(iface, 'changed::clock-format', refresh);

        return page;
    }

    /** Your current wallpaper, made small, for the previews. Null if it cannot be loaded. */
    _wallpaperTexture() {
        try {
            const source = Gio.SettingsSchemaSource.get_default();
            if (!source.lookup('org.gnome.desktop.background', true))
                return null;
            const bg = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
            if (bg.get_string('picture-options') === 'none')
                return null;
            const iface = this._interfaceSettings();
            const dark = iface?.settings_schema.has_key('color-scheme') &&
                iface.get_string('color-scheme') === 'prefer-dark';
            let uri = dark && bg.settings_schema.has_key('picture-uri-dark')
                ? bg.get_string('picture-uri-dark') : '';
            if (!uri)
                uri = bg.get_string('picture-uri');
            const path = uri ? Gio.File.new_for_commandline_arg(uri).get_path() : null;
            if (!path || /\.xml$/i.test(path))
                return null;
            const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 800, -1, true);
            return Gdk.Texture.new_for_pixbuf(pixbuf);
        } catch (e) {
            console.log(`[Frosted Top Bar] Could not load the wallpaper for the preview: ${e}`);
            return null;
        }
    }

    _lockScreenNow() {
        Gio.DBus.session.call(
            'org.gnome.ScreenSaver', '/org/gnome/ScreenSaver', 'org.gnome.ScreenSaver',
            'Lock', null, null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (_e) {
                    try {
                        GLib.spawn_command_line_async('loginctl lock-session');
                    } catch (e) {
                        console.log(`[Frosted Top Bar] Could not lock the screen: ${e}`);
                    }
                }
            });
    }

    // ======================================================================
    // Tab 6: Help
    // ======================================================================

    _helpPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Help',
            icon_name: 'help-about-symbolic',
        });

        // ---- About ----
        const about = new Adw.PreferencesGroup({title: 'About'});
        page.add(about);
        const versionName = this.metadata['version-name'] ?? String(this.metadata.version ?? '');
        const extRow = new Adw.ActionRow({title: 'Frosted Top Bar', subtitle: `Version ${versionName}`});
        about.add(extRow);
        const shellRow = new Adw.ActionRow({title: 'Your GNOME Shell version', subtitle: 'Checking...'});
        about.add(shellRow);
        import('resource:///org/gnome/Shell/Extensions/js/misc/config.js')
            .then(Config => {
                shellRow.subtitle = Config.PACKAGE_VERSION ?? 'Unknown';
            })
            .catch(() => {
                shellRow.subtitle = 'Unknown';
            });

        // ---- Blur my Shell ----
        about.add(new Adw.ActionRow({
            title: 'Using Blur my Shell?',
            subtitle:
                'The bar blurs what is behind it by itself ("Built-in blur" on the Look tab). ' +
                'You can switch off "Panel" in Blur my Shell, it is not needed for the top bar. ' +
                'If your browser or other windows look blurry or see-through, that comes from ' +
                'Blur my Shell > Applications, not from this extension.',
            subtitle_lines: 0,
        }));

        // ---- Start over ----
        const reset = new Adw.PreferencesGroup({title: 'Start over'});
        page.add(reset);
        const resetRow = new Adw.ActionRow({
            title: 'Reset all Frosted Top Bar settings',
            subtitle: 'Goes back to the default look. GNOME\'s own clock settings are not changed.',
        });
        const resetBtn = new Gtk.Button({label: 'Reset', valign: Gtk.Align.CENTER});
        resetBtn.add_css_class('destructive-action');
        let armedId = 0;
        const disarm = () => {
            if (armedId)
                GLib.source_remove(armedId);
            armedId = 0;
            resetBtn.label = 'Reset';
        };
        resetBtn.connect('clicked', () => {
            if (!armedId) {
                // First click: ask for a second click, so nothing is lost by accident.
                resetBtn.label = 'Click again to reset';
                armedId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
                    armedId = 0;
                    resetBtn.label = 'Reset';
                    return GLib.SOURCE_REMOVE;
                });
                return;
            }
            disarm();
            this._saveAll({}, settings.settings_schema.list_keys());
        });
        resetBtn.connect('destroy', disarm);
        resetRow.add_suffix(resetBtn);
        reset.add(resetRow);

        // ---- Trouble ----
        const trouble = new Adw.PreferencesGroup({
            title: 'If something goes wrong',
            description: 'Copy a command, paste it in Terminal (Ctrl + Alt + T) and press Enter.',
        });
        page.add(trouble);
        trouble.add(this._commandRow('Turn the extension off', `gnome-extensions disable ${UUID}`));
        trouble.add(this._commandRow('Turn it back on', `gnome-extensions enable ${UUID}`));
        trouble.add(this._commandRow('Normal lock screen back (keeps the top bar)',
            'dconf write /org/gnome/shell/extensions/frosted-top-bar/lockscreen-custom false'));
        trouble.add(this._commandRow('Open this window from Terminal', `gnome-extensions prefs ${UUID}`));

        return page;
    }

    _commandRow(title, command) {
        const row = new Adw.ActionRow({title, subtitle: command, subtitle_selectable: true});
        row.add_css_class('property');
        const button = new Gtk.Button({
            icon_name: 'edit-copy-symbolic',
            tooltip_text: 'Copy',
            valign: Gtk.Align.CENTER,
        });
        button.add_css_class('flat');
        button.connect('clicked', () => {
            copyToClipboard(command);
            button.icon_name = 'object-select-symbolic';
            GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                button.icon_name = 'edit-copy-symbolic';
                return GLib.SOURCE_REMOVE;
            });
        });
        row.add_suffix(button);
        return row;
    }

    // ======================================================================
    // Small building blocks
    // ======================================================================

    _switchRow(settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({title, subtitle});
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _comboRow(settings, key, title, subtitle, values, labels) {
        const row = new Adw.ComboRow({title, subtitle, model: Gtk.StringList.new(labels)});
        const sync = () => {
            const i = Math.max(0, values.indexOf(settings.get_string(key)));
            if (row.selected !== i)
                row.selected = i;
        };
        sync();
        row.connect('notify::selected', () => {
            const v = values[row.selected];
            if (v !== undefined && v !== settings.get_string(key))
                settings.set_string(key, v);
        });
        this._watch(settings, `changed::${key}`, sync);
        return row;
    }

    _colorRow(settings, key, title, subtitle, withAlpha) {
        const row = new Adw.ActionRow({title, subtitle});
        const button = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({with_alpha: withAlpha, modal: true}),
            valign: Gtk.Align.CENTER,
        });
        const load = () => {
            const rgba = new Gdk.RGBA();
            if (rgba.parse(settings.get_string(key)) && !rgba.equal(button.get_rgba()))
                button.set_rgba(rgba);
        };
        load();
        button.connect('notify::rgba', () => {
            // Only save a real change, not the same colour written another way
            // ("#ffffff" and "rgb(255,255,255)").
            const saved = new Gdk.RGBA();
            if (saved.parse(settings.get_string(key)) && saved.equal(button.get_rgba()))
                return;
            settings.set_string(key, button.get_rgba().to_string());
        });
        this._watch(settings, `changed::${key}`, load);
        row.add_suffix(button);
        row.activatable_widget = button;
        return row;
    }

    _scaleRow(settings, key, title, subtitle, min, max, unit) {
        const row = new Adw.ActionRow({title, subtitle});
        const scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, min, max, 1);
        scale.set_draw_value(true);
        scale.set_value_pos(Gtk.PositionType.RIGHT);
        scale.set_digits(0);
        // Same width on every row, so all the sliders line up.
        scale.set_size_request(240, -1);
        scale.set_valign(Gtk.Align.CENTER);
        scale.set_format_value_func((_s, v) => `${Math.round(v)}${unit}`);
        scale.set_value(settings.get_int(key));
        scale.connect('value-changed', () => {
            const v = Math.round(scale.get_value());
            if (v !== settings.get_int(key))
                settings.set_int(key, v);
        });
        this._watch(settings, `changed::${key}`, () => {
            const v = settings.get_int(key);
            if (Math.round(scale.get_value()) !== v)
                scale.set_value(v);
        });
        row.add_suffix(scale);
        return row;
    }

    /** Grey out rows when a setting they depend on is off. */
    _sensitiveWhen(settings, rows, key, test) {
        const sync = () => {
            const on = test(settings);
            for (const r of rows)
                r.sensitive = on;
        };
        sync();
        this._watch(settings, `changed::${key}`, sync);
    }
}
