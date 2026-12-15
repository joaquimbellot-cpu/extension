bash <<'FROSTED_TOP_BAR_REMOVE'
# Frosted Top Bar: removes the extension and its saved settings.
UUID="frosted-top-bar@hunch8"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "$HOME/.local/share/gnome-shell/extensions/$UUID"
rm -rf "$HOME/.cache/$UUID"
rm -rf "$HOME/.local/share/fonts/frosted-top-bar"
fc-cache -f "$HOME/.local/share/fonts" >/dev/null 2>&1 || true
dconf reset -f /org/gnome/shell/extensions/frosted-top-bar/ 2>/dev/null || true
echo "Frosted Top Bar removed. Log out and back in to get the normal bar back."
FROSTED_TOP_BAR_REMOVE
