#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="Things 4"
BIN_NAME="Things4"
APP_BUNDLE="build/${APP_NAME}.app"

echo "==> Building (universal: arm64 + x86_64)"
swift build -c release --arch arm64 --arch x86_64
BIN_DIR="$(swift build -c release --arch arm64 --arch x86_64 --show-bin-path)"

echo "==> Icon"
# The icon's sources are icon/AppIcon.icon (Icon Composer layers: Default, Dark, Clear and Tinted on
# macOS 26+) and icon/AppIcon.icns (the same icon flattened, for older systems and for Macs without
# Xcode). Both are made by tools/icon/render.swift; run it again after changing the design:
#   swift tools/icon/render.swift build/icon --package icon/AppIcon.icon && cp build/icon/AppIcon.icns icon/
ICON_CAR=""
if [ -d icon/AppIcon.icon ] && xcrun --find actool >/dev/null 2>&1 && xcrun actool --version >/dev/null 2>&1; then
  rm -rf build/icon-car && mkdir -p build/icon-car
  if xcrun actool icon/AppIcon.icon --compile build/icon-car --app-icon AppIcon --platform macosx \
       --minimum-deployment-target 14.0 --target-device mac --enable-on-demand-resources NO \
       --output-partial-info-plist build/icon-car/partial.plist >/dev/null && [ -f build/icon-car/Assets.car ]; then
    ICON_CAR=build/icon-car
    echo "   layered icon compiled (Assets.car)"
  else
    echo "   actool couldn't compile icon/AppIcon.icon: using the flat icon only"
  fi
elif [ -f icon/prebuilt/Assets.car ]; then
  # Compiled on GitHub's Xcode (.github/workflows/icon.yml): rerun it after changing icon/AppIcon.icon.
  rm -rf build/icon-car && mkdir -p build/icon-car && cp icon/prebuilt/* build/icon-car/
  ICON_CAR=build/icon-car
  echo "   layered icon from icon/prebuilt (compiled with Xcode on GitHub)"
else
  echo "   no actool (Xcode): using the flat icon only (macOS still tints it for Clear and Tinted)"
fi

echo "==> Workspace design (web)"
# Faces made on Notion Faces live in assets/faces (git-ignored); the web build ships them.
if [ -d assets/faces ]; then mkdir -p web/public/faces && cp assets/faces/*.png web/public/faces/ 2>/dev/null || true; fi
if command -v npm >/dev/null 2>&1; then
  (cd web && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npm run build --silent)
else
  echo "   npm not found: the app builds without the workspace design"
fi

echo "==> Assembling ${APP_BUNDLE}"
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
cp "${BIN_DIR}/${BIN_NAME}" "$APP_BUNDLE/Contents/MacOS/${BIN_NAME}"
if [ -f web/dist/index.html ]; then
  mkdir -p "$APP_BUNDLE/Contents/Resources/web"
  cp -R web/dist/. "$APP_BUNDLE/Contents/Resources/web/"
fi
cp icon/AppIcon.icns "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
if [ -n "$ICON_CAR" ]; then
  cp "$ICON_CAR/Assets.car" "$APP_BUNDLE/Contents/Resources/Assets.car"
  # actool also renders an .icns from the layers; it's the better fallback when present.
  [ -f "$ICON_CAR/AppIcon.icns" ] && cp "$ICON_CAR/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
fi
# Things 3 list icons, if extracted locally into assets/ThingsIcons (see .gitignore).
if [ -d assets/ThingsIcons ]; then
  mkdir -p "$APP_BUNDLE/Contents/Resources/ThingsIcons"
  cp assets/ThingsIcons/*.png "$APP_BUNDLE/Contents/Resources/ThingsIcons/"
fi

cat > "$APP_BUNDLE/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>Things 4</string>
    <key>CFBundleDisplayName</key><string>Things 4</string>
    <key>CFBundleIdentifier</key><string>com.tanay.things4</string>
    <key>CFBundleExecutable</key><string>Things4</string>
    <key>CFBundleIconFile</key><string>AppIcon</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>1.1.0</string>
    <key>CFBundleVersion</key><string>4</string>
    <key>LSMinimumSystemVersion</key><string>14.0</string>
    <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
    <key>NSHighResolutionCapable</key><true/>
    <key>NSPrincipalClass</key><string>NSApplication</string>
    <key>NSCalendarsFullAccessUsageDescription</key><string>Things 4 shows your calendar events next to your to-dos in Today and Upcoming. Events are only read, never changed.</string>
    <key>NSAppleEventsUsageDescription</key><string>Quick Entry with Autofill (⌃⌥Space) links the web page, Mail message or file you are looking at.</string>
    <key>NSRemindersFullAccessUsageDescription</key><string>Things 4 copies your to-do reminders to a “Things 4” list so your iPhone and Apple Watch remind you too.</string>
    <key>NSRemindersUsageDescription</key><string>Things 4 copies your to-do reminders to a “Things 4” list so your iPhone and Apple Watch remind you too.</string>
    <key>NSCalendarsUsageDescription</key><string>Things 4 shows your calendar events next to your to-dos in Today and Upcoming.</string>
    <key>CFBundleURLTypes</key>
    <array>
        <dict>
            <key>CFBundleURLName</key><string>com.tanay.things4</string>
            <key>CFBundleURLSchemes</key><array><string>things4</string></array>
        </dict>
    </array>
    <key>NSHumanReadableCopyright</key><string>Things 4 — free and open-source software.</string>
</dict>
</plist>
PLIST
# A new build number every build, so macOS refreshes its cached icon and metadata.
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $(date +%Y%m%d%H%M)" "$APP_BUNDLE/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${THINGS4_VERSION:-1.8}" "$APP_BUNDLE/Contents/Info.plist"
# The layered icon is found by name in Assets.car; CFBundleIconFile stays for older systems.
if [ -n "$ICON_CAR" ]; then
  /usr/libexec/PlistBuddy -c "Add :CFBundleIconName string AppIcon" "$APP_BUNDLE/Contents/Info.plist"
fi

# Sign with the local "Plain Local Signing" certificate when it's there (it lives in its own
# keychain). A stable certificate keeps Things 4 the same
# app to macOS across rebuilds, so Keychain "Always Allow" and privacy permissions stick.
# No hardened runtime: it would block Apple Events (Ghostty, Calendar) without entitlements.
SIGN_KEYCHAIN="$HOME/Library/Keychains/plain-signing.keychain-db"
if [ -f "$SIGN_KEYCHAIN" ] && security find-certificate -c "Plain Local Signing" "$SIGN_KEYCHAIN" >/dev/null 2>&1; then
    echo "==> Signing (Plain Local Signing)"
    # The keychain's password stays out of the repo: a private file, or THINGS4_SIGNING_PASSWORD.
    PASS_FILE="$HOME/Library/Application Support/Things4/signing-password"
    SIGN_PASS="${THINGS4_SIGNING_PASSWORD:-$( [ -f "$PASS_FILE" ] && cat "$PASS_FILE" )}"
    [ -n "$SIGN_PASS" ] && security unlock-keychain -p "$SIGN_PASS" "$SIGN_KEYCHAIN" >/dev/null 2>&1 || true
    codesign --force --deep --keychain "$SIGN_KEYCHAIN" --sign "Plain Local Signing" \
        -r='designated => identifier "com.tanay.things4" and certificate leaf[subject.CN] = "Plain Local Signing"' "$APP_BUNDLE"
else
    echo "==> Signing (ad hoc)"
    # Pin the designated requirement to the bundle ID: the default ad-hoc requirement is the
    # build's cdhash, so macOS forgot the Calendar permission after every rebuild.
    codesign --force --deep --sign - -r='designated => identifier "com.tanay.things4"' "$APP_BUNDLE"
fi

echo
echo "Built: $APP_BUNDLE"
echo "Install: cp -R \"$APP_BUNDLE\" /Applications/"
