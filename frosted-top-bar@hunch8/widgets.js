// Things Frosted Top Bar can add to the top bar:
//  * RAM: a small ring and the percentage. Click it for a "computer details"
//    menu (memory, processor, graphics, disk, swap, internet, temperature,
//    time since start, the apps using the most memory, keep awake).
//  * Internet speed: download and (optionally) upload speed.
//  * Coffee cup: click it to keep the screen awake (no dimming, no screen
//    lock, no sleep), like the Caffeine extension.
//  * Workspace numbers in place of the Activities button.
//
// The numbers come from the files Linux keeps in /proc and /sys, read every
// two seconds. Nothing is sent anywhere.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const SAMPLE_SECONDS = 2;
const WARN_COLOR = [1.0, 0.42, 0.37]; // soft red, for "almost full"
const CUP_ON_COLOR = [1.0, 0.72, 0.30]; // warm amber, for "keep awake is on"
const TOP_APPS = 5;

const decoder = new TextDecoder();

function readText(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? decoder.decode(bytes) : null;
    } catch (_e) {
        return null;
    }
}

function listDir(path) {
    const names = [];
    try {
        const dir = Gio.File.new_for_path(path);
        const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = en.next_file(null)) !== null)
            names.push(info.get_name());
        en.close(null);
    } catch (_e) {
        // Not there on this computer.
    }
    return names;
}

/** A vertical St.BoxLayout on every GNOME version (48 renamed "vertical"). */
function vbox(params = {}) {
    const box = new St.BoxLayout(params);
    if ('orientation' in box)
        box.orientation = Clutter.Orientation.VERTICAL;
    else
        box.vertical = true;
    return box;
}

function fmtGB(bytes) {
    const gb = bytes / 1024 ** 3;
    return gb >= 100 ? gb.toFixed(0) : gb.toFixed(1);
}

/** Memory size for the "top apps" list: 850 MB, 1.2 GB. */
function fmtSize(bytes) {
    if (bytes >= 1024 ** 3)
        return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** Internet speed, in the units people know from speed tests (1 KB = 1000 bytes). */
export function fmtSpeed(bytesPerSecond) {
    const b = Math.max(0, bytesPerSecond);
    if (b < 1e6)
        return `${Math.round(b / 1e3)} KB/s`;
    if (b < 1e7)
        return `${(b / 1e6).toFixed(1)} MB/s`;
    if (b < 1e9)
        return `${Math.round(b / 1e6)} MB/s`;
    return `${(b / 1e9).toFixed(1)} GB/s`;
}

function fmtUptime(seconds) {
    const m = Math.floor(seconds / 60);
    const d = Math.floor(m / 1440);
    const h = Math.floor((m % 1440) / 60);
    if (d > 0)
        return `${d} day${d === 1 ? '' : 's'} ${h} h`;
    if (h > 0)
        return `${h} h ${m % 60} min`;
    return `${m} min`;
}

// ---------------------------------------------------------------------------
// Reading the numbers
// ---------------------------------------------------------------------------

/**
 * Reads memory, processor and internet numbers every two seconds and tells
 * whoever is listening. One shared reader for all the widgets.
 */
export class SystemStats {
    constructor() {
        this._listeners = new Set();
        this._timerId = 0;
        this._prevCpu = null;
        this._prevNet = null;
        this._cpuTempPath = undefined;
        this._gpu = undefined;
        this.memTotal = 0;
        this.memUsed = 0;
        this.memPercent = 0;
        this.swapTotal = 0;
        this.swapUsed = 0;
        this.cpuPercent = 0;
        this.down = 0;
        this.up = 0;
        this.sample();
    }

    addListener(fn) {
        this._listeners.add(fn);
        if (!this._timerId) {
            this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, SAMPLE_SECONDS, () => {
                this.sample();
                for (const l of this._listeners)
                    l(this);
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    removeListener(fn) {
        this._listeners.delete(fn);
        if (!this._listeners.size)
            this._stopTimer();
    }

    destroy() {
        this._listeners.clear();
        this._stopTimer();
    }

    _stopTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
    }

    sample() {
        this._sampleMemory();
        this._sampleCpu();
        this._sampleNet();
    }

    _sampleMemory() {
        const text = readText('/proc/meminfo');
        if (!text)
            return;
        const kb = {};
        for (const line of text.split('\n')) {
            const m = /^(\w+):\s+(\d+)/.exec(line);
            if (m)
                kb[m[1]] = Number(m[2]);
        }
        const total = kb.MemTotal ?? 0;
        const avail = kb.MemAvailable ?? ((kb.MemFree ?? 0) + (kb.Buffers ?? 0) + (kb.Cached ?? 0));
        this.memTotal = total * 1024;
        this.memUsed = Math.max(0, total - avail) * 1024;
        this.memPercent = total ? 100 * (total - avail) / total : 0;
        this.swapTotal = (kb.SwapTotal ?? 0) * 1024;
        this.swapUsed = Math.max(0, (kb.SwapTotal ?? 0) - (kb.SwapFree ?? 0)) * 1024;
    }

    _sampleCpu() {
        const text = readText('/proc/stat');
        const line = text?.split('\n').find(l => l.startsWith('cpu '));
        if (!line)
            return;
        const v = line.trim().split(/\s+/).slice(1).map(Number);
        const idle = (v[3] ?? 0) + (v[4] ?? 0); // idle + iowait
        const total = v.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
        if (this._prevCpu) {
            const dt = total - this._prevCpu.total;
            const di = idle - this._prevCpu.idle;
            if (dt > 0)
                this.cpuPercent = Math.max(0, Math.min(100, 100 * (dt - di) / dt));
        }
        this._prevCpu = {total, idle};
    }

    _sampleNet() {
        const text = readText('/proc/net/dev');
        if (!text)
            return;
        let rx = 0, tx = 0;
        for (const line of text.split('\n').slice(2)) {
            const m = /^\s*([^:\s]+):\s*(.*)$/.exec(line);
            if (!m)
                continue;
            const name = m[1];
            // Only real connections: not the computer talking to itself, and
            // not the virtual networks of containers and virtual machines.
            if (name === 'lo' || /^(veth|docker|br-|virbr|vnet|vmnet|lxc|lxd|podman|cni|flannel|tailscale|zt)/.test(name))
                continue;
            const f = m[2].trim().split(/\s+/).map(Number);
            rx += f[0] || 0;
            tx += f[8] || 0;
        }
        const now = GLib.get_monotonic_time() / 1e6;
        if (this._prevNet) {
            const dt = now - this._prevNet.time;
            if (dt > 0.2) {
                // A counter can go backwards when a connection is reset.
                this.down = Math.max(0, rx - this._prevNet.rx) / dt;
                this.up = Math.max(0, tx - this._prevNet.tx) / dt;
            }
        }
        this._prevNet = {rx, tx, time: now};
    }

    // ---- Read only when the details menu is open ----

    /** Processor temperature in °C, or null if this computer does not tell. */
    cpuTemp() {
        if (this._cpuTempPath === undefined) {
            this._cpuTempPath = null;
            const wanted = ['k10temp', 'coretemp', 'zenpower', 'cpu_thermal', 'soc_thermal', 'acpitz'];
            let best = Infinity;
            for (const hw of listDir('/sys/class/hwmon')) {
                const name = (readText(`/sys/class/hwmon/${hw}/name`) ?? '').trim();
                const rank = wanted.indexOf(name);
                const path = `/sys/class/hwmon/${hw}/temp1_input`;
                if (rank >= 0 && rank < best && GLib.file_test(path, GLib.FileTest.EXISTS)) {
                    best = rank;
                    this._cpuTempPath = path;
                }
            }
            if (!this._cpuTempPath) {
                for (const zone of listDir('/sys/class/thermal')) {
                    const type = (readText(`/sys/class/thermal/${zone}/type`) ?? '').trim();
                    if (/x86_pkg_temp|cpu|soc/i.test(type)) {
                        this._cpuTempPath = `/sys/class/thermal/${zone}/temp`;
                        break;
                    }
                }
            }
        }
        if (!this._cpuTempPath)
            return null;
        const milli = Number((readText(this._cpuTempPath) ?? '').trim());
        return Number.isFinite(milli) && milli > 0 ? Math.round(milli / 1000) : null;
    }

    /** Graphics card use (and temperature), where Linux tells it (AMD and some Intel). */
    gpu() {
        if (this._gpu === undefined) {
            this._gpu = null;
            for (const card of listDir('/sys/class/drm')) {
                if (!/^card\d+$/.test(card))
                    continue;
                const busy = `/sys/class/drm/${card}/device/gpu_busy_percent`;
                if (GLib.file_test(busy, GLib.FileTest.EXISTS)) {
                    let temp = null;
                    for (const hw of listDir(`/sys/class/drm/${card}/device/hwmon`)) {
                        const p = `/sys/class/drm/${card}/device/hwmon/${hw}/temp1_input`;
                        if (GLib.file_test(p, GLib.FileTest.EXISTS))
                            temp = p;
                    }
                    this._gpu = {busy, temp};
                    break;
                }
            }
        }
        if (!this._gpu)
            return null;
        const percent = Number((readText(this._gpu.busy) ?? '').trim());
        if (!Number.isFinite(percent))
            return null;
        const milli = this._gpu.temp ? Number((readText(this._gpu.temp) ?? '').trim()) : NaN;
        return {percent, temp: Number.isFinite(milli) && milli > 0 ? Math.round(milli / 1000) : null};
    }

    disk() {
        try {
            const info = Gio.File.new_for_path(GLib.get_home_dir())
                .query_filesystem_info('filesystem::size,filesystem::free', null);
            const size = info.get_attribute_uint64('filesystem::size');
            const free = info.get_attribute_uint64('filesystem::free');
            return size > 0 ? {size, used: size - free} : null;
        } catch (_e) {
            return null;
        }
    }

    uptime() {
        const s = Number((readText('/proc/uptime') ?? '').split(' ')[0]);
        return Number.isFinite(s) ? s : null;
    }

    /**
     * The apps using the most memory. Every process is counted towards the
     * app it belongs to (found by walking up to a process that has a window),
     * so a web browser's many helper processes add up under its name.
     */
    topApps(count = TOP_APPS) {
        const pageSize = 4096;
        const procs = new Map();
        for (const name of listDir('/proc')) {
            if (!/^\d+$/.test(name))
                continue;
            const stat = readText(`/proc/${name}/stat`);
            if (!stat)
                continue;
            const close = stat.lastIndexOf(')');
            const comm = stat.slice(stat.indexOf('(') + 1, close);
            const f = stat.slice(close + 2).split(' ');
            const ppid = Number(f[1]);
            const rss = Number(f[21]) * pageSize;
            procs.set(Number(name), {ppid, comm, rss: rss > 0 ? rss : 0});
        }

        const appOfPid = new Map();
        for (const app of Shell.AppSystem.get_default().get_running()) {
            for (const pid of app.get_pids())
                appOfPid.set(pid, app);
        }

        const totals = new Map();
        for (const [pid, p] of procs) {
            if (!p.rss)
                continue;
            let app = null;
            let cur = pid;
            for (let i = 0; i < 24 && cur > 1; i++) {
                app = appOfPid.get(cur);
                if (app)
                    break;
                cur = procs.get(cur)?.ppid ?? 0;
            }
            const key = app ? `app:${app.get_id()}` : `p:${p.comm}`;
            const entry = totals.get(key) ?? {app, name: app ? app.get_name() : null, pid, comm: p.comm, bytes: 0};
            entry.bytes += p.rss;
            totals.set(key, entry);
        }
        const top = [...totals.values()].sort((a, b) => b.bytes - a.bytes).slice(0, count);
        for (const entry of top)
            entry.name ??= processName(entry.pid, entry.comm);
        return top;
    }
}

/** A readable name for a program without a window, like "Evolution source registry". */
function processName(pid, comm) {
    if (comm === 'gnome-shell')
        return 'Desktop (GNOME Shell)';
    // The kernel cuts names at 15 letters; the command line has the full one.
    let name = comm;
    const cmd = readText(`/proc/${pid}/cmdline`);
    if (cmd) {
        const first = GLib.path_get_basename(cmd.split('\0')[0] || '');
        if (first && first.startsWith(comm.slice(0, 12)))
            name = first;
    }
    name = name.replace(/\.(bin|py|sh|exe)$/i, '').replace(/[-_]+/g, ' ').trim();
    return name ? name[0].toUpperCase() + name.slice(1) : comm;
}

// ---------------------------------------------------------------------------
// Keep awake (the coffee cup)
// ---------------------------------------------------------------------------

/**
 * Asks GNOME not to dim, lock or sleep, the same way video players do
 * ("inhibit idle and suspend"). Lives as long as the extension, so it stays
 * on while the screen is locked by hand, and is let go when the extension
 * is turned off or you log out.
 */
export class KeepAwake {
    constructor() {
        this.active = false;
        this._cookie = null;
        this._listeners = new Set();
        this._destroyed = false;
    }

    addListener(fn) {
        this._listeners.add(fn);
    }

    removeListener(fn) {
        this._listeners.delete(fn);
    }

    toggle() {
        this.setActive(!this.active);
    }

    setActive(on) {
        if (this._destroyed || on === this.active)
            return;
        this.active = on;
        if (on)
            this._inhibit();
        else
            this._release();
        this._notify();
    }

    destroy() {
        this._release();
        this.active = false;
        this._destroyed = true;
        this._listeners.clear();
    }

    _notify() {
        for (const l of this._listeners)
            l(this.active);
    }

    _inhibit() {
        Gio.DBus.session.call(
            'org.gnome.SessionManager', '/org/gnome/SessionManager', 'org.gnome.SessionManager', 'Inhibit',
            // 4 = do not suspend, 8 = do not dim, blank or lock when idle.
            new GLib.Variant('(susu)', ['frosted-top-bar', 0, 'Keep awake is on (coffee cup in the top bar)', 4 | 8]),
            new GLib.VariantType('(u)'), Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                let cookie = null;
                try {
                    [cookie] = conn.call_finish(res).deepUnpack();
                } catch (e) {
                    console.error(`[Frosted Top Bar] Could not keep the screen awake: ${e.message}`);
                    if (!this._destroyed && this.active) {
                        this.active = false;
                        this._notify();
                    }
                    return;
                }
                // Turned off again (or the extension stopped) while waiting.
                if (this._destroyed || !this.active || this._cookie !== null)
                    this._uninhibit(cookie);
                else
                    this._cookie = cookie;
            });
    }

    _release() {
        if (this._cookie !== null) {
            this._uninhibit(this._cookie);
            this._cookie = null;
        }
    }

    _uninhibit(cookie) {
        Gio.DBus.session.call(
            'org.gnome.SessionManager', '/org/gnome/SessionManager', 'org.gnome.SessionManager', 'Uninhibit',
            new GLib.Variant('(u)', [cookie]), null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (_e) {
                    // Already gone (for example after a restart of the session).
                }
            });
    }
}

// ---------------------------------------------------------------------------
// Small drawings (they take the colour of the text around them)
// ---------------------------------------------------------------------------

function inkOf(area) {
    const c = area.get_theme_node().get_foreground_color();
    return [c.red / 255, c.green / 255, c.blue / 255, c.alpha / 255];
}

function makeArea(styleClass, draw) {
    const area = new St.DrawingArea({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER});
    area.connect('repaint', a => {
        const cr = a.get_context();
        const [w, h] = a.get_surface_size();
        try {
            draw(cr, w, h, inkOf(a));
        } finally {
            cr.$dispose();
        }
    });
    return area;
}

function drawRing(cr, w, h, ink, percent) {
    const s = Math.min(w, h);
    const lw = Math.max(1.5, s * 0.15);
    const r = (s - lw) / 2;
    const cx = w / 2, cy = h / 2;
    cr.setLineWidth(lw);
    cr.setSourceRGBA(ink[0], ink[1], ink[2], ink[3] * 0.3);
    cr.arc(cx, cy, r, 0, 2 * Math.PI);
    cr.stroke();
    if (percent <= 0)
        return;
    const color = percent >= 90 ? WARN_COLOR : ink;
    cr.setSourceRGBA(color[0], color[1], color[2], ink[3]);
    cr.setLineCap(1); // round
    const start = -Math.PI / 2;
    cr.arc(cx, cy, r, start, start + 2 * Math.PI * Math.min(percent, 100) / 100);
    cr.stroke();
}

function drawArrow(cr, w, h, ink, down) {
    // A 12 x 16 arrow, scaled to fit.
    const k = Math.min(w / 12, h / 16);
    cr.translate((w - 12 * k) / 2, (h - 16 * k) / 2);
    cr.scale(k, k);
    if (!down) {
        cr.translate(0, 16);
        cr.scale(1, -1);
    }
    cr.setSourceRGBA(...ink);
    cr.setLineWidth(2);
    cr.setLineCap(1);
    cr.setLineJoin(1);
    cr.moveTo(6, 2);
    cr.lineTo(6, 14);
    cr.moveTo(1.5, 9.5);
    cr.lineTo(6, 14);
    cr.lineTo(10.5, 9.5);
    cr.stroke();
}

function drawCup(cr, w, h, ink, on) {
    // Drawn on a 24 x 24 grid, like the picture in the prototype.
    const k = Math.min(w, h) / 24;
    cr.translate((w - 24 * k) / 2, (h - 24 * k) / 2);
    cr.scale(k, k);
    const color = on ? CUP_ON_COLOR : ink;
    cr.setSourceRGBA(color[0], color[1], color[2], on ? ink[3] : ink[3] * 0.85);
    cr.setLineWidth(2);
    cr.setLineCap(1);
    cr.setLineJoin(1);
    // Cup
    cr.moveTo(4, 8);
    cr.lineTo(17, 8);
    cr.lineTo(17, 14);
    cr.arc(12, 14, 5, 0, Math.PI / 2);
    cr.lineTo(9, 19);
    cr.arc(9, 14, 5, Math.PI / 2, Math.PI);
    cr.closePath();
    if (on)
        cr.fillPreserve();
    cr.stroke();
    // Handle
    cr.moveTo(17, 9.5);
    cr.lineTo(18.5, 9.5);
    cr.arc(18.5, 12, 2.5, -Math.PI / 2, Math.PI / 2);
    cr.lineTo(17, 14.5);
    cr.stroke();
    // Saucer
    cr.moveTo(2.5, 22);
    cr.lineTo(18.5, 22);
    cr.stroke();
    if (on) {
        // Steam
        for (const x of [8.5, 12.5]) {
            cr.moveTo(x, 1.5);
            cr.curveTo(x, 3.2, x + 1.2, 3.2, x + 1.2, 5);
        }
        cr.stroke();
    }
}

function drawMeter(cr, w, h, ink, percent) {
    const r = h / 2;
    const bar = (width, color, alpha) => {
        if (width <= 0)
            return;
        cr.setSourceRGBA(color[0], color[1], color[2], alpha);
        cr.newSubPath();
        cr.arc(r, r, r, Math.PI / 2, 3 * Math.PI / 2);
        cr.arc(Math.max(r, width - r), r, r, -Math.PI / 2, Math.PI / 2);
        cr.closePath();
        cr.fill();
    };
    bar(w, ink, ink[3] * 0.25);
    const p = Math.max(0, Math.min(100, percent));
    if (p > 0)
        bar(Math.max(h, w * p / 100), p >= 90 ? WARN_COLOR : ink, ink[3]);
}

// ---------------------------------------------------------------------------
// RAM: ring + percent, with the computer details menu
// ---------------------------------------------------------------------------

export const RamButton = GObject.registerClass(
class FrostedTopBarRamButton extends PanelMenu.Button {
    _init(stats, keepAwake) {
        super._init(0.5, 'Computer details');
        this.add_style_class_name('fgb-ram');
        this._stats = stats;
        this._keepAwake = keepAwake;
        this._percent = 0;
        this._style = 'ring';

        const box = new St.BoxLayout({style_class: 'fgb-stat', y_align: Clutter.ActorAlign.CENTER});
        this._ring = makeArea('fgb-ring', (cr, w, h, ink) => drawRing(cr, w, h, ink, this._percent));
        this._label = new St.Label({style_class: 'fgb-value fgb-ram-value', y_align: Clutter.ActorAlign.CENTER});
        box.add_child(this._ring);
        box.add_child(this._label);
        this.add_child(box);

        this._buildMenu();

        this._onStats = () => this._refresh();
        stats.addListener(this._onStats);
        this._onAwake = on => {
            if (this._awakeItem.state !== on)
                this._awakeItem.setToggleState(on);
        };
        keepAwake.addListener(this._onAwake);
        this.connect('destroy', () => {
            stats.removeListener(this._onStats);
            keepAwake.removeListener(this._onAwake);
        });
        this._refresh();
    }

    setStyle(style) {
        this._style = style;
        this._ring.visible = style === 'ring';
        this._refresh();
    }

    _refresh() {
        const p = Math.round(this._stats.memPercent);
        this._percent = p;
        this._label.text = this._style === 'ring' ? `${p}%` : `RAM ${p}%`;
        this._ring.queue_repaint();
        if (this.menu.isOpen)
            this._refreshMenu();
    }

    // ---- The menu ----

    _buildMenu() {
        this.menu.box.add_style_class_name('fgb-details');

        // Title
        const head = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'fgb-d-head'});
        head.add_child(new St.Label({text: 'Your computer', style_class: 'fgb-d-title', x_expand: true}));
        head.add_child(new St.Label({text: GLib.get_host_name(), style_class: 'fgb-d-dim', y_align: Clutter.ActorAlign.CENTER}));
        this.menu.addMenuItem(head);

        this._rows = {};
        for (const [key, name] of [
            ['mem', 'Memory'], ['cpu', 'Processor'], ['gpu', 'Graphics'],
            ['disk', 'Disk'], ['swap', 'Swap'],
        ])
            this._rows[key] = this._meterRow(name);

        this._netRow = this._textRow('Internet');
        this._upRow = this._textRow('Turned on');

        // Apps using the most memory
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const appsHead = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'fgb-d-sub'});
        appsHead.add_child(new St.Label({text: 'Using the most memory', style_class: 'fgb-d-dim'}));
        this.menu.addMenuItem(appsHead);
        this._appsSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._appsSection);

        // Keep awake, and a way to the full System Monitor
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._awakeItem = new PopupMenu.PopupSwitchMenuItem('Keep the screen awake', this._keepAwake.active);
        this._awakeItem.connect('toggled', (_i, on) => this._keepAwake.setActive(on));
        this.menu.addMenuItem(this._awakeItem);

        const monitor = ['org.gnome.SystemMonitor.desktop', 'gnome-system-monitor.desktop',
            'gnome-system-monitor_gnome-system-monitor.desktop', 'io.missioncenter.MissionCenter.desktop']
            .map(id => Shell.AppSystem.get_default().lookup_app(id)).find(Boolean);
        if (monitor) {
            const open = new PopupMenu.PopupMenuItem(`Open ${monitor.get_name()}`);
            open.connect('activate', () => monitor.activate());
            this.menu.addMenuItem(open);
        }

        this.menu.connect('open-state-changed', (_m, open) => {
            if (open)
                this._refreshMenu(true);
        });
    }

    _meterRow(name) {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'fgb-d-row'});
        const label = new St.Label({text: name, style_class: 'fgb-d-name', y_align: Clutter.ActorAlign.CENTER});
        const row = {item, percent: 0};
        // Same-width meters, and the numbers lined up on the right.
        row.meter = makeArea('fgb-d-meter', (cr, w, h, ink) => drawMeter(cr, w, h, ink, row.percent));
        row.value = new St.Label({
            style_class: 'fgb-d-value',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        item.add_child(label);
        item.add_child(row.meter);
        item.add_child(row.value);
        this.menu.addMenuItem(item);
        return row;
    }

    _textRow(name) {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'fgb-d-row'});
        item.add_child(new St.Label({text: name, style_class: 'fgb-d-name', y_align: Clutter.ActorAlign.CENTER}));
        const value = new St.Label({style_class: 'fgb-d-text', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        item.add_child(value);
        this.menu.addMenuItem(item);
        return value;
    }

    _setMeter(row, percent, text) {
        row.item.visible = text !== null;
        if (text === null)
            return;
        row.percent = percent;
        row.value.text = text;
        row.meter.queue_repaint();
    }

    _refreshMenu(withApps = false) {
        const s = this._stats;
        this._setMeter(this._rows.mem, s.memPercent, `${fmtGB(s.memUsed)} of ${fmtGB(s.memTotal)} GB`);

        const temp = s.cpuTemp();
        this._setMeter(this._rows.cpu, s.cpuPercent,
            `${Math.round(s.cpuPercent)}%${temp !== null ? `  ·  ${temp}°C` : ''}`);

        const gpu = s.gpu();
        this._setMeter(this._rows.gpu, gpu?.percent ?? 0,
            gpu ? `${Math.round(gpu.percent)}%${gpu.temp !== null ? `  ·  ${gpu.temp}°C` : ''}` : null);

        const disk = s.disk();
        this._setMeter(this._rows.disk, disk ? 100 * disk.used / disk.size : 0,
            disk ? `${fmtGB(disk.used)} of ${fmtGB(disk.size)} GB` : null);

        this._setMeter(this._rows.swap, s.swapTotal ? 100 * s.swapUsed / s.swapTotal : 0,
            s.swapTotal ? `${fmtGB(s.swapUsed)} of ${fmtGB(s.swapTotal)} GB` : null);

        this._netRow.text = `↓ ${fmtSpeed(s.down)}     ↑ ${fmtSpeed(s.up)}`;
        const up = s.uptime();
        this._upRow.text = up !== null ? fmtUptime(up) : '';

        // Every other refresh is enough for the app list.
        this._appTick = (this._appTick ?? 0) + 1;
        if (withApps || this._appTick % 2 === 0)
            this._refreshApps();
    }

    _refreshApps() {
        let apps = [];
        try {
            apps = this._stats.topApps();
        } catch (e) {
            console.log(`[Frosted Top Bar] Could not list apps: ${e}`);
        }
        this._appsSection.removeAll();
        for (const a of apps) {
            const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'fgb-d-app'});
            const icon = a.app
                ? a.app.create_icon_texture(16)
                : new St.Icon({icon_name: 'application-x-executable-symbolic', icon_size: 16});
            icon.add_style_class_name('fgb-d-icon');
            item.add_child(icon);
            item.add_child(new St.Label({text: a.name, style_class: 'fgb-d-appname', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
            item.add_child(new St.Label({text: fmtSize(a.bytes), style_class: 'fgb-d-value', y_align: Clutter.ActorAlign.CENTER}));
            this._appsSection.addMenuItem(item);
        }
    }
});

// ---------------------------------------------------------------------------
// Internet speed
// ---------------------------------------------------------------------------

export const NetSpeed = GObject.registerClass(
class FrostedTopBarNetSpeed extends PanelMenu.Button {
    _init(stats) {
        super._init(0.5, 'Internet speed', true);
        this.add_style_class_name('fgb-net');
        // Just numbers to read: no click, no hover highlight.
        this.reactive = false;
        this.can_focus = false;
        this.track_hover = false;
        this._stats = stats;

        const box = new St.BoxLayout({style_class: 'fgb-stat fgb-net-box', y_align: Clutter.ActorAlign.CENTER});
        this._downArrow = makeArea('fgb-arrow', (cr, w, h, ink) => drawArrow(cr, w, h, ink, true));
        this._down = new St.Label({style_class: 'fgb-value fgb-net-value', y_align: Clutter.ActorAlign.CENTER});
        this._upArrow = makeArea('fgb-arrow fgb-arrow-up', (cr, w, h, ink) => drawArrow(cr, w, h, ink, false));
        this._up = new St.Label({style_class: 'fgb-value fgb-net-value', y_align: Clutter.ActorAlign.CENTER});
        for (const a of [this._downArrow, this._down, this._upArrow, this._up])
            box.add_child(a);
        this.add_child(box);

        this._onStats = () => this._refresh();
        stats.addListener(this._onStats);
        this.connect('destroy', () => stats.removeListener(this._onStats));
        this._refresh();
    }

    setStyle(style) {
        const both = style !== 'down';
        this._upArrow.visible = both;
        this._up.visible = both;
    }

    _refresh() {
        this._down.text = fmtSpeed(this._stats.down);
        this._up.text = fmtSpeed(this._stats.up);
    }
});

// ---------------------------------------------------------------------------
// Coffee cup: keep the screen awake
// ---------------------------------------------------------------------------

export const CupButton = GObject.registerClass(
class FrostedTopBarCupButton extends PanelMenu.Button {
    _init(keepAwake) {
        super._init(0.5, 'Keep the screen awake', true);
        this.add_style_class_name('fgb-cup-button');
        this._keepAwake = keepAwake;
        this._cup = makeArea('fgb-cup', (cr, w, h, ink) => drawCup(cr, w, h, ink, this._keepAwake.active));
        this.add_child(this._cup);

        this._onAwake = on => {
            this._cup.queue_repaint();
            if (on)
                this.add_style_pseudo_class('checked');
            else
                this.remove_style_pseudo_class('checked');
        };
        keepAwake.addListener(this._onAwake);
        this.connect('destroy', () => keepAwake.removeListener(this._onAwake));
        this._onAwake(keepAwake.active);
    }

    vfunc_event(event) {
        const type = event.type();
        if (type === Clutter.EventType.BUTTON_RELEASE || type === Clutter.EventType.TOUCH_END) {
            this._keepAwake.toggle();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    vfunc_key_press_event(event) {
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_space || key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter) {
            this._keepAwake.toggle();
            return Clutter.EVENT_STOP;
        }
        return super.vfunc_key_press_event(event);
    }
});

// ---------------------------------------------------------------------------
// Workspace numbers
// ---------------------------------------------------------------------------

export const WorkspaceNumbers = GObject.registerClass(
class FrostedTopBarWorkspaceNumbers extends PanelMenu.Button {
    _init() {
        super._init(0.0, 'Workspaces', true);
        this.add_style_class_name('fgb-ws-button-box');
        // Each number has its own highlight, so the whole group has none.
        this.track_hover = false;
        this.can_focus = false;

        this._box = new St.BoxLayout({style_class: 'fgb-ws', y_align: Clutter.ActorAlign.CENTER});
        this.add_child(this._box);

        const wm = global.workspace_manager;
        const rebuild = () => this._rebuild();
        this._wmSignals = [
            wm.connect('notify::n-workspaces', rebuild),
            wm.connect('active-workspace-changed', rebuild),
            wm.connect('workspaces-reordered', rebuild),
        ];
        this.connect('destroy', () => {
            for (const id of this._wmSignals)
                wm.disconnect(id);
            this._wmSignals = [];
        });
        this.connect('scroll-event', (_a, event) => this._onScroll(event));
        this._rebuild();
    }

    vfunc_event(_event) {
        // Clicks are handled by each number.
        return Clutter.EVENT_PROPAGATE;
    }

    _rebuild() {
        const wm = global.workspace_manager;
        const n = wm.get_n_workspaces();
        const active = wm.get_active_workspace_index();
        this._box.destroy_all_children();
        for (let i = 0; i < n; i++) {
            const button = new St.Button({
                label: String(i + 1),
                style_class: i === active ? 'fgb-ws-number fgb-ws-active' : 'fgb-ws-number',
                y_align: Clutter.ActorAlign.CENTER,
                can_focus: true,
            });
            button.connect('clicked', () => {
                // The one you are on opens Activities, like the button it replaces.
                if (i === wm.get_active_workspace_index())
                    Main.overview.toggle();
                else
                    wm.get_workspace_by_index(i)?.activate(global.get_current_time());
            });
            this._box.add_child(button);
        }
    }

    _onScroll(event) {
        const dir = event.get_scroll_direction();
        let step = 0;
        if (dir === Clutter.ScrollDirection.UP || dir === Clutter.ScrollDirection.LEFT)
            step = -1;
        else if (dir === Clutter.ScrollDirection.DOWN || dir === Clutter.ScrollDirection.RIGHT)
            step = 1;
        if (!step)
            return Clutter.EVENT_PROPAGATE;
        const wm = global.workspace_manager;
        const target = wm.get_active_workspace_index() + step;
        if (target >= 0 && target < wm.get_n_workspaces())
            wm.get_workspace_by_index(target).activate(global.get_current_time());
        return Clutter.EVENT_STOP;
    }
});
