// Settings window for Frosted Top Bar (GNOME 45+).
//
// Four tabs: Look, Layout, Text & clock, Help.
// Every control writes straight to GSettings, and the extension restyles the
// bar right away, so there is no "Save" button.

import Adw from 'gi://Adw';
import Cairo from 'cairo';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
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
    'text-color-mode', 'text-color', 'button-shape',
];

const PRESETS = [
    {
        name: 'Midnight glass',
        description: 'The default: dark frosted glass, floating, rounded',
        values: {},
    },
    {
        name: 'Frosted white',
        description: 'Bright frosted glass with dark text',
        values: {
            'tint-color': '#f4f4f7', 'transparency': 28,
            'border-color': 'rgba(255,255,255,0.55)', 'text-color-mode': 'dark',
        },
    },
    {
        name: 'Crystal clear',
        description: 'Almost invisible glass with a thin outline',
        values: {
            'tint-color': '#ffffff', 'transparency': 90, 'blur-strength': 45,
            'border-color': 'rgba(255,255,255,0.35)', 'shadow': false,
            'text-color-mode': 'light',
        },
    },
    {
        name: 'Ocean',
        description: 'Deep blue fading into teal',
        values: {
            'tint-color': '#0f2b5b', 'gradient': true, 'gradient-color': '#0f7c7c',
            'transparency': 22, 'border-color': 'rgba(120,220,255,0.25)',
        },
    },
    {
        name: 'Sunset',
        description: 'Plum fading into warm orange',
        values: {
            'tint-color': '#6b1d5c', 'gradient': true, 'gradient-color': '#d9622b',
            'transparency': 18, 'border-color': 'rgba(255,200,150,0.25)',
            'text-color-mode': 'light',
        },
    },
    {
        name: 'Mint',
        description: 'Soft pastel green with dark text',
        values: {
            'tint-color': '#cdeee0', 'transparency': 20,
            'border-color': 'rgba(255,255,255,0.5)', 'text-color-mode': 'dark',
        },
    },
    {
        name: 'Floating island',
        description: 'A shorter, pill-shaped bar floating in the middle',
        values: {
            'gap-top': 8, 'gap-sides': 140, 'corner-radius': 40, 'bar-height': 36,
            'bar-padding': 14, 'shadow-size': 18, 'shadow-opacity': 45,
        },
    },
    {
        name: 'Classic solid',
        description: 'Solid black, full width, square: like normal Ubuntu',
        values: {
            'tint-color': '#000000', 'transparency': 0, 'blur-strength': 0,
            'floating': false, 'corner-radius': 0, 'border-width': 0,
            'shadow': false, 'bar-height': 32, 'bar-padding': 0,
        },
    },
];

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
    const r = Math.min(v['corner-radius'] * k, barH / 2);
    const alpha = 1 - v['transparency'] / 100;
    const tint = parseRgba(v['tint-color']);
    const tint2 = parseRgba(v['gradient-color']);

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
        window.add(this._textPage(settings));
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

        edge.add(this._switchRow(settings, 'shadow', 'Shadow', 'A soft shadow under the bar'));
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
        const v = this._presetValues(settings, preset);
        settings.delay();
        for (const [key, value] of Object.entries(v)) {
            if (typeof value === 'boolean')
                settings.set_boolean(key, value);
            else if (typeof value === 'number')
                settings.set_int(key, value);
            else
                settings.set_string(key, value);
        }
        settings.apply();
    }

    _presetButton(settings, preset) {
        const v = this._presetValues(settings, preset);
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
        this._sensitiveWhen(settings, gaps, 'floating', s => s.get_boolean('floating'));

        // ---- Shape and size ----
        const shape = new Adw.PreferencesGroup({title: 'Shape and size'});
        page.add(shape);
        shape.add(this._scaleRow(settings, 'corner-radius', 'Roundness', 'How round the corners are', 0, 40, ' px'));
        shape.add(this._switchRow(settings, 'round-top', 'Round the top corners', ''));
        shape.add(this._switchRow(settings, 'round-bottom', 'Round the bottom corners', ''));
        shape.add(this._scaleRow(settings, 'bar-height', 'Bar height', 'How tall the bar is', 20, 64, ' px'));
        shape.add(this._scaleRow(settings, 'bar-padding', 'Inner padding',
            'Space inside the bar at its left and right ends', 0, 40, ' px'));

        // ---- Items on the bar ----
        const items = new Adw.PreferencesGroup({
            title: 'Items on the bar',
            description: 'This also applies to icons from your other extensions, like a music player.',
        });
        page.add(items);
        items.add(this._scaleRow(settings, 'item-spacing', 'Space between items', '', 2, 24, ' px'));
        items.add(this._switchRow(settings, 'hover-highlight', 'Highlight on hover',
            'Show a soft highlight when the mouse is over an item'));
        items.add(this._comboRow(settings, 'button-shape', 'Highlight shape', '',
            ['pill', 'rounded', 'square'], ['Pill', 'Rounded', 'Square']));
        items.add(this._switchRow(settings, 'hide-activities', 'Hide the Activities button',
            'You can still open Activities with the Super key'));
        items.add(this._comboRow(settings, 'clock-position', 'Clock position', 'Where the clock sits',
            ['left', 'center', 'right'], ['Left', 'Centre', 'Right']));

        return page;
    }

    // ======================================================================
    // Tab 3: Text & clock
    // ======================================================================

    _textPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Text & clock',
            icon_name: 'preferences-system-time-symbolic',
        });

        // ---- Text and icons ----
        const text = new Adw.PreferencesGroup({title: 'Text and icons'});
        page.add(text);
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
        clock.add(this._fontRow(settings));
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

    _fontRow(settings) {
        const row = new Adw.ActionRow({title: 'Clock font'});
        const button = new Gtk.FontDialogButton({
            dialog: new Gtk.FontDialog({title: 'Pick a font for the clock', modal: true}),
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
        const sync = () => {
            const family = settings.get_string('clock-font').trim();
            row.subtitle = family ? family : 'System font';
            clear.sensitive = family !== '';
            let shown = family;
            if (!shown) {
                const iface = this._interfaceSettings();
                shown = iface ? iface.get_string('font-name') : 'Sans';
            }
            syncing = true;
            button.font_desc = Pango.FontDescription.from_string(shown);
            syncing = false;
        };
        sync();
        this._watch(settings, 'changed::clock-font', sync);
        button.connect('notify::font-desc', () => {
            if (syncing)
                return;
            const family = button.font_desc?.get_family() ?? '';
            if (family && family !== settings.get_string('clock-font'))
                settings.set_string('clock-font', family);
        });
        clear.connect('clicked', () => settings.set_string('clock-font', ''));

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
    // Tab 4: Help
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
                'With Blur set to "Automatic", Blur my Shell does the blurring when its "Panel" blur ' +
                'is switched on, and this extension adds the colour and shape. For the best match, ' +
                'open Blur my Shell > Panel and turn off "Override background". If the blur looks ' +
                'shifted or square when the bar floats, set Blur to "Built-in blur" on the Look tab ' +
                'and switch off "Panel" in Blur my Shell.',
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
            settings.delay();
            for (const key of settings.settings_schema.list_keys())
                settings.reset(key);
            settings.apply();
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
            const value = button.get_rgba().to_string();
            if (value !== settings.get_string(key))
                settings.set_string(key, value);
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
        scale.set_hexpand(true);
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
