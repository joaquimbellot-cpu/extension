# Frosted Top Bar

A GNOME Shell extension for Ubuntu that turns the black top bar into frosted glass.
You can make the bar float with rounded corners, and change its colours, shape, text
and clock from a settings window.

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
Your settings are kept.

## Change the look

Open the **Extensions** app and click the gear next to "Frosted Top Bar", or run:

    gnome-extensions prefs frosted-top-bar@hunch8

Changes show up straight away, without logging out.

![The settings window](docs/settings-window.png)

The settings window has four tabs:

- **Look**
  - Quick themes: Midnight glass, Frosted white, Crystal clear, Ocean, Sunset, Mint,
    Floating island, Classic solid. One click to try one.
  - Tint colour, transparency, and an optional two-colour gradient.
  - Blur: automatic (works with Blur my Shell), built-in, or off. Blur strength.
  - Border thickness and colour. Shadow on or off, its size and darkness.
  - Keep the glass in the Activities overview, or let it turn clear like normal GNOME.
- **Layout**
  - Floating on or off, with separate gaps above, at the sides and below the bar.
    Big side gaps make a short "island" bar in the middle.
  - Roundness, and whether the top and bottom corners are rounded.
  - Bar height and inner padding.
  - Space between items, the hover highlight and its shape (pill, rounded, square).
  - Hide the Activities button. Move the clock to the left, centre or right.
- **Text & clock**
  - Text and icon colour: automatic, white, dark, or your own colour.
  - Text size, text weight, icon size.
  - Clock style, clock font (a font picker) and clock size.
  - GNOME's own clock options: 24-hour clock, day of the week, date, seconds.
  - Custom clock text, with ready-made examples and a live preview.
    For example `%a %-d %b  %H:%M` shows "Sat 13 Dec  14:05".
- **Help**
  - Your GNOME version, a reset button that puts everything back to the default look,
    and commands you can copy if something goes wrong.

All of this also applies to icons from your other top-bar extensions, such as a
music mini player.

## About Blur my Shell

The **Blur** setting is on "Automatic" by default:

- If Blur my Shell's **Panel** blur is on, Blur my Shell does the blurring and this
  extension adds the tint, shape and spacing. Nothing is blurred twice.
- For the best match, open Blur my Shell's settings, go to **Panel** and turn off
  **Override background**.
- If Blur my Shell's Panel blur is off (or Blur my Shell is off), the built-in blur is used.
- If the blur looks shifted or square while the bar floats, choose **Built-in blur** and
  switch off **Panel** in Blur my Shell.

## Undo it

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

## For developers

```
frosted-top-bar@hunch8/       the extension (ESM, GNOME 45+)
  extension.js                restyles the bar; generates a stylesheet from the settings
  prefs.js                    the settings window (libadwaita)
  stylesheet.css              small static styles
  schemas/                    GSettings schema
install-frosted-top-bar.sh    one-command installer (generated, do not edit by hand)
uninstall-frosted-top-bar.sh  removes the extension and its settings
tools/build.sh                checks the files, rebuilds the installer and dist/*.zip
```

After changing anything in `frosted-top-bar@hunch8/`, run `./tools/build.sh` and commit the
regenerated `install-frosted-top-bar.sh`.

Why a generated stylesheet instead of inline styles: GNOME clears the top bar's inline
style whenever the Activities overview closes, and St copies CSS margins onto the actor on
every restyle. Putting the look in a stylesheet keeps it in place.

Why the built-in blur sits on its own layer: GNOME draws the top bar into an off-screen
buffer, so a background blur placed on the bar itself only sees an empty buffer. The blur
is drawn on a layer just below the bar instead.
