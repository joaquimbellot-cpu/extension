# Frosted Top Bar

A GNOME Shell extension for Ubuntu that turns the black top bar into frosted glass.
You can make the bar float with rounded corners, and change its colours, shape, text
and clock from a settings window.

Since version 8 the default is **clean glass, like a Mac**: a slim 26 px see-through
strip across the top with Inter letters. When a window fills the screen, the bar takes
the colour of the top of that window, so the bar and, say, Chrome's tab strip look like
one piece (with dark text on light windows). Since 8.1 each item on the bar (the clock,
the workspace numbers, the RAM ring, the internet speed and each icon) sits in its own
small glass bubble; turn that off under Layout, "Glass around the items". Fullscreen apps can keep the bar, or hide it
and slide it down when you push the pointer to the top, like a Mac. The plum pill from
version 6 is still one click away under Quick themes. It also adds a few things to the
bar:

- **RAM ring**: how full the memory is. Click it for your computer details (memory,
  processor, graphics, disk, swap, temperature, internet, time since start, and the apps
  using the most memory).
- **Internet speed**: download and upload, right now.
- **Coffee cup**: click it to keep the screen awake (no dimming, locking or sleep).
- **Workspace numbers** in place of the Activities button.
- **Clean letters** (Inter, close to the Mac's font; the rounded Nunito is there too, both
  installed by the installer) and the day and time in the middle ("Wed 10:29").

![The new bar: on the desktop, with a full-screen window, and the details menu](docs/new-bar.png)

It also makes the **lock screen clear** instead of blurred, with settings for blur,
darkness and a colour tint.

Works on GNOME Shell 45 and newer (Ubuntu 23.10, 24.04, 24.10, 25.04, 25.10, 26.04).
Tested on GNOME Shell 46 (Ubuntu 24.04).

![The top bar with different quick themes](docs/bar-themes.png)

## Install (one step)

1. Open **Terminal** (press `Ctrl` + `Alt` + `T`).
2. Copy this line, paste it into Terminal (`Ctrl` + `Shift` + `V`) and press `Enter`:

   ```
   wget -qO- https://raw.githubusercontent.com/joaquimbellot-cpu/extension/main/install-frosted-top-bar.sh | bash
   ```

3. **Log out and log back in** (top-right corner, then **Power > Log Out**).
   Ubuntu only loads new extensions when you log in.

The installer checks your GNOME version first. If it is older than 45 it stops and
changes nothing.

Already have an older version? Run the same line again, then log out and in.
Your settings are kept, except that updating from version 7 or older switches the bar
once to the new clean glass look (pick another quick theme any time, the plum pill is
still there).

## Change the look

Open the **Extensions** app and click the gear next to "Frosted Top Bar", or run:

    gnome-extensions prefs frosted-top-bar@hunch8

Changes show up straight away, without logging out.

![The settings window](docs/settings-window.png)

The settings window has six tabs:

- **Look**
  - Quick themes: Clean glass (the default), Plum pill, Midnight glass (full width), Floating glass, Frosted white,
    Crystal clear, Ocean, Sunset, Mint, Floating island, Classic solid. One click to try one.
  - Tint colour, transparency, and an optional two-colour gradient.
  - Blur: automatic (works with Blur my Shell), built-in, or off. Blur strength.
  - Border thickness and colour. Shadow on or off, its size and darkness.
  - Keep the glass in the Activities overview, or let it turn clear like normal GNOME.
- **Layout**
  - Fullscreen apps: by default the bar stays when an app or video goes fullscreen, and the
    app is drawn slightly shorter so it starts just below the bar. "Like a Mac" hides the
    bar and slides it down over the app when you push the pointer against the top of the
    screen. You can also keep the bar on top of the app, or hide it like normal GNOME
    (Layout tab > Fullscreen apps).
  - Floating on or off, with separate gaps above, at the sides and below the bar. Rounded
    corners and the shadow are for the floating bar.
    Big side gaps make a short "island" bar in the middle.
  - Black around the bar: fill the gaps with a colour instead of the wallpaper.
  - Turn solid and close the gaps when a window fills the screen (maximised, or snapped
    to the top), in the colour of that window or in the bar's own colour.
  - Roundness, and whether the top and bottom corners are rounded.
  - Bar height and inner padding.
  - Space between items, the hover highlight and its shape (pill, rounded, square).
  - Glass around the items: a small glass bubble around each item (the default), one
    glass island for each side and the clock, or none.
  - Hide the Activities button. Move the clock to the left, centre or right.
- **Widgets**
  - RAM (a ring, or the words "RAM 62%"), internet speed (download and upload, or
    download only), the coffee cup, and workspace numbers. Each one on or off.
- **Text & clock**
  - The font for the whole bar (Inter, the clean Mac-like one, by default; Nunito is the
    rounded one).
  - Text and icon colour: automatic, white, dark, or your own colour.
  - Text size, text weight, icon size.
  - Clock style, clock font (a font picker) and clock size.
  - GNOME's own clock options: 24-hour clock, day of the week, date, seconds.
  - Custom clock text, with ready-made examples and a live preview.
    For example `%a %-d %b  %H:%M` shows "Sat 13 Dec  14:05".
- **Lock screen**
  - A live preview with your own wallpaper.
  - Quick looks: Clear, Crystal, Soft frost, Night, GNOME default. One click to try one.
  - Blur on or off, blur strength, darkness, tint colour and tint strength.
  - A **Lock** button, to see the real lock screen straight away.
- **Help**
  - Your GNOME version, a reset button that puts everything back to the default look,
    and commands you can copy if something goes wrong.

All of this also applies to icons from your other top-bar extensions, such as a
music mini player.

## Lock screen

![The lock screen: normal, Clear, Soft frost and Night](docs/lock-screen-looks.png)

Normally Ubuntu shows your wallpaper very blurred and darker when the screen is locked.
With this extension the wallpaper stays **clear** (sharp, just a little darker so the
clock is easy to read). Change it on the **Lock screen** tab:

- **Blur the wallpaper**: off keeps it sharp. Turn it on and pick a **blur strength**
  (the normal lock screen is about 90).
- **Darkness**: 0 shows your wallpaper as bright as it is.
- **Tint colour** and **tint strength**: lay a colour over the wallpaper.
- **Change the lock screen**: switch it off to get the normal blurred lock screen back.

Press **Lock** on that tab to see the result. Type your password to come back.

Good to know:

- Only the wallpaper changes. Your open windows always stay hidden while the screen is locked.
- The **login screen** (where you pick your name after turning the computer on) is drawn
  by the system before extensions start, so it keeps its normal look.
- If Blur my Shell's **Lock screen** blur is on, these settings win while
  "Change the lock screen" is on. Nothing needs to be switched off in Blur my Shell.

![The Lock screen tab](docs/lock-screen-settings.png)

## About Blur my Shell

The bar uses its own **Built-in blur** by default, so it does not need Blur my Shell:

- You can switch off **Panel** in Blur my Shell. It is not needed for the top bar.
- If you'd rather let Blur my Shell blur the bar, set Blur to **Automatic**. Blur my Shell
  always blurs the full-width strip at the top of the screen, so keep Floating off then.
- If your browser or other windows look blurry or see-through (for example around the
  address bar), that comes from Blur my Shell's **Applications** page, not from this
  extension. Turn it off there.

## Undo it

- **Normal lock screen back, keep the top bar:** on the **Lock screen** tab, switch off
  **Change the lock screen**.
- **Turn it off:** switch it off in the Extensions app, or run
  `gnome-extensions disable frosted-top-bar@hunch8`
- **Remove it completely** (also forgets its settings): paste this into Terminal, then
  log out and in:

  ```
  wget -qO- https://raw.githubusercontent.com/joaquimbellot-cpu/extension/main/uninstall-frosted-top-bar.sh | bash
  ```

### If the desktop will not start properly

1. Press `Ctrl` + `Alt` + `F3` to get a text login screen.
2. Log in with your username and password.
3. Type this and press `Enter`:

       rm -rf ~/.local/share/gnome-shell/extensions/frosted-top-bar@hunch8

4. Type `sudo reboot` and press `Enter`.

Your computer comes back with the normal top bar.

## Good to know

- In the Activities overview the bar goes clear, like normal GNOME, unless you switch on
  "Keep the glass in Activities".
- With the built-in blur, the very ends of a rounded bar are tinted but not blurred. This
  keeps the blur from showing as square corners outside the rounded shape.
- The settings "What the clock shows" are GNOME's own clock settings, so they also change
  in GNOME's Settings app. The reset button does not touch them.
- The RAM, processor and internet numbers are read from your own computer (`/proc` and
  `/sys`) every two seconds. Nothing is sent anywhere.
- The coffee cup turns itself off when you log out. It stays on while you lock the
  screen by hand.

## For developers

```
frosted-top-bar@hunch8/       the extension (ESM, GNOME 45+)
  extension.js                restyles the bar; generates a stylesheet from the settings;
                              black strip and "solid when a window touches the bar"
  widgets.js                  RAM ring + details menu, internet speed, coffee cup,
                              workspace numbers
  lockscreen.js               the lock screen background (blur, darkness, tint)
  prefs.js                    the settings window (libadwaita)
  stylesheet.css              small static styles
  schemas/                    GSettings schema
fonts/                        Inter and Nunito (SIL Open Font License, see
                              fonts/Inter-OFL.txt and fonts/OFL.txt); the installer
                              puts them in ~/.local/share/fonts/frosted-top-bar
install-frosted-top-bar.sh    one-command installer (generated, do not edit by hand)
uninstall-frosted-top-bar.sh  removes the extension and its settings
tools/build.sh                checks the files, rebuilds the installer and dist/*.zip
```

After changing anything in `frosted-top-bar@hunch8/`, run `./tools/build.sh` and commit the
regenerated `install-frosted-top-bar.sh`.

Why a generated stylesheet instead of inline styles: GNOME clears the top bar's inline
style whenever the Activities overview closes, and St copies CSS margins onto the actor on
every restyle. Putting the look in a stylesheet keeps it in place.

Why the extension also runs on the lock screen: metadata.json has
`"session-modes": ["user", "unlock-dialog"]`, so GNOME keeps it on while the screen is
locked. The top bar part switches itself off while locked (as GNOME did before) and comes
back after unlocking; only lockscreen.js stays active. It gives each new unlock dialog its
own background methods, so it wins over GNOME's blur and over Blur my Shell's lock screen
patch, whichever extension loaded first.

Why the built-in blur sits on its own layer: GNOME draws the top bar into an off-screen
buffer, so a background blur placed on the bar itself only sees an empty buffer. The blur
is drawn on a layer just below the bar instead.
