#!/usr/bin/env python3
"""Configure the generated Capacitor Android project for Apex GP.

`npx cap add android` creates a generic project (My App, version 1, no release
signing, placeholder icons). This script turns it into Apex GP (app id stays com.dlox.driftcar so
updates keep installing over older builds) without
touching any Kotlin/Java source:

  * sets the application id, versionCode and versionName,
  * wires release signing to environment variables (fed from GitHub secrets),
  * locks the activity to landscape and enables true edge-to-edge immersive
    fullscreen (hidden status + navigation bars, content drawn into the notch),
  * replaces every Android launcher icon and splash screen with our original
    Python-generated artwork.

Used by .github/workflows/build-apk.yml. Example:

    export DRIFT_KEYSTORE_PATH=/path/to/release.jks
    export DRIFT_KEYSTORE_PASSWORD=... DRIFT_KEY_PASSWORD=... DRIFT_KEY_ALIAS=driftcar
    python tools/configure_android.py --version-code 1001 --version-name 1.0.1
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
APP_ID = "com.dlox.driftcar"
APP_NAME = "Apex GP"

ICON_SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
FOREGROUND_SIZES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}

SPLASH_SIZES = {
    "drawable": (960, 640),
    "drawable-land-mdpi": (480, 320),
    "drawable-land-hdpi": (800, 480),
    "drawable-land-xhdpi": (1280, 720),
    "drawable-land-xxhdpi": (1600, 960),
    "drawable-land-xxxhdpi": (1920, 1280),
    "drawable-port-mdpi": (320, 480),
    "drawable-port-hdpi": (480, 800),
    "drawable-port-xhdpi": (720, 1280),
    "drawable-port-xxhdpi": (960, 1600),
    "drawable-port-xxxhdpi": (1280, 1920),
}

ADAPTIVE_XML = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
"""


def fail(message: str) -> None:
    print(f"configure_android: ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def read(path: Path) -> str:
    if not path.exists():
        fail(f"expected file not found: {path}")
    return path.read_text(encoding="utf-8")


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


# ------------------------------------------------------------------ gradle ----
def patch_gradle(path: Path, version_code: int, version_name: str) -> None:
    text = read(path)

    text, n = re.subn(r'namespace\s*=\s*["\'][^"\']+["\']', f'namespace = "{APP_ID}"', text, count=1)
    if n != 1:
        fail("could not find namespace in app/build.gradle")
    text, n = re.subn(r'applicationId\s+["\'][^"\']+["\']', f'applicationId "{APP_ID}"', text, count=1)
    if n != 1:
        fail("could not find applicationId in app/build.gradle")
    text, n = re.subn(r"\bversionCode\s+\d+", f"versionCode {version_code}", text, count=1)
    if n != 1:
        fail("could not find versionCode in app/build.gradle")
    text, n = re.subn(r'\bversionName\s+["\'][^"\']*["\']', f'versionName "{version_name}"', text, count=1)
    if n != 1:
        fail("could not find versionName in app/build.gradle")

    signing_block = """    signingConfigs {
        release {
            // Supplied through environment variables from GitHub Actions secrets.
            def ksPath = System.getenv("DRIFT_KEYSTORE_PATH")
            if (ksPath) {
                storeFile file(ksPath)
                storePassword System.getenv("DRIFT_KEYSTORE_PASSWORD")
                keyAlias System.getenv("DRIFT_KEY_ALIAS")
                keyPassword System.getenv("DRIFT_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            minifyEnabled false
            shrinkResources false
            signingConfig signingConfigs.release
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
    }
"""

    # Replace a previous signingConfigs/buildTypes pair, or just buildTypes.
    pair = re.compile(r"    signingConfigs\s*\{.*?\n    buildTypes\s*\{.*?\n    \}\n", re.S)
    if pair.search(text):
        text = pair.sub(signing_block, text, count=1)
    else:
        only = re.compile(r"    buildTypes\s*\{.*?\n    \}\n", re.S)
        if not only.search(text):
            fail("could not find buildTypes block in app/build.gradle")
        text = only.sub(signing_block, text, count=1)

    if "signingConfig signingConfigs.release" not in text:
        fail("release signing config was not inserted")
    write(path, text)


# ---------------------------------------------------------------- manifest ----
def patch_manifest(path: Path) -> None:
    text = read(path)
    if "android:screenOrientation" not in text:
        needle = 'android:name=".MainActivity"'
        if needle not in text:
            fail("MainActivity entry not found in AndroidManifest.xml")
        text = text.replace(
            needle,
            needle + '\n            android:screenOrientation="sensorLandscape"',
            1,
        )
    if "android:hardwareAccelerated" not in text:
        text = text.replace(
            "<application",
            "<application\n        android:hardwareAccelerated=\"true\"",
            1,
        )
    if 'android:screenOrientation="sensorLandscape"' not in text:
        fail("landscape orientation was not applied to AndroidManifest.xml")
    write(path, text)


FULLSCREEN_ITEMS = '''        <item name="android:windowFullscreen">true</item>
        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>
        <item name="android:windowDrawsSystemBarBackgrounds">true</item>
        <item name="android:windowTranslucentStatus">false</item>
        <item name="android:windowTranslucentNavigation">false</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:navigationBarColor">@android:color/transparent</item>
        <item name="android:windowNoTitle">true</item>
        <item name="android:windowActionModeOverlay">true</item>
'''


def patch_styles(res: Path) -> None:
    """Make every app theme draw edge-to-edge behind hidden system bars."""
    path = res / "values" / "styles.xml"
    text = read(path)
    for style_name in ("AppTheme.NoActionBar", "AppTheme.NoActionBarLaunch"):
        pattern = re.compile(
            rf'(<style name="{re.escape(style_name)}"[^>]*>)(.*?)(</style>)',
            re.S,
        )
        match = pattern.search(text)
        if not match:
            fail(f"could not find {style_name} in res/values/styles.xml")
        body = match.group(2)
        # Always replace the existing fullscreen block so upgrades pick up the
        # latest flags instead of keeping a stale one from an older template.
        marker = '<item name="android:windowFullscreen">true</item>'
        if marker in body:
            body = body[: body.index(marker)].rstrip() + "\n" + FULLSCREEN_ITEMS
        else:
            body = body.rstrip() + "\n" + FULLSCREEN_ITEMS
        text = text[: match.start()] + match.group(1) + body + match.group(3) + text[match.end() :]
    write(path, text)


MAIN_ACTIVITY_JAVA = '''package __APP_ID__;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

// Generated by tools/configure_android.py.
// True immersive fullscreen for Samsung / One UI and Android 15+ edge-to-edge:
// hides both the status bar (battery / clock) and gesture nav bar, draws into
// the display cutout, and re-applies sticky immersive mode whenever the window
// regains focus or the system briefly reveals the bars.
public class MainActivity extends BridgeActivity {

    private final Handler hideHandler = new Handler(Looper.getMainLooper());
    private final Runnable hideRunnable = new Runnable() {
        @Override
        public void run() {
            enterImmersiveMode();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        enterImmersiveMode();
        scheduleReapply();
        getWindow().getDecorView().setOnSystemUiVisibilityChangeListener(new View.OnSystemUiVisibilityChangeListener() {
            @Override
            public void onSystemUiVisibilityChange(int visibility) {
                boolean fullscreen = (visibility & View.SYSTEM_UI_FLAG_FULLSCREEN) != 0;
                if (!fullscreen) hideHandler.postDelayed(hideRunnable, 350);
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        enterImmersiveMode();
        scheduleReapply();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enterImmersiveMode();
            scheduleReapply();
        }
    }

    private void scheduleReapply() {
        hideHandler.removeCallbacks(hideRunnable);
        hideHandler.postDelayed(hideRunnable, 250);
        hideHandler.postDelayed(hideRunnable, 900);
        hideHandler.postDelayed(hideRunnable, 1800);
    }

    @SuppressWarnings("deprecation")
    private void enterImmersiveMode() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        window.clearFlags(WindowManager.LayoutParams.FLAG_FORCE_NOT_FULLSCREEN);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
            WindowInsetsController insets = window.getInsetsController();
            if (insets != null) {
                insets.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                insets.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
            }
        }
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
        View decor = window.getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
}
'''


def patch_main_activity(android: Path) -> None:
    path = android / "app" / "src" / "main" / "java" / Path(*APP_ID.split(".")) / "MainActivity.java"
    write(path, MAIN_ACTIVITY_JAVA.replace("__APP_ID__", APP_ID))


def patch_strings(path: Path) -> None:
    text = read(path)
    replacements = {
        "app_name": APP_NAME,
        "title_activity_main": APP_NAME,
        "package_name": APP_ID,
        "custom_url_scheme": APP_ID,
    }
    for key, value in replacements.items():
        text, n = re.subn(
            rf'(<string name="{key}">).*?(</string>)',
            rf"\g<1>{value}\g<2>",
            text,
            count=1,
        )
        if n != 1:
            fail(f"could not find string resource {key}")
    write(path, text)


def patch_colors(res: Path) -> None:
    path = res / "values" / "ic_launcher_background.xml"
    if path.exists():
        text = read(path)
        text = re.sub(r'(<color name="ic_launcher_background">).*?(</color>)', r"\g<1>#07090E\g<2>", text)
        write(path, text)


# ----------------------------------------------------------- brand artwork ----
def _cover(img: Image.Image, width: int, height: int) -> Image.Image:
    """Scale img to cover (width, height), cropping the overflow centrally."""
    scale = max(width / img.width, height / img.height)
    nw = max(width, int(round(img.width * scale)))
    nh = max(height, int(round(img.height * scale)))
    resized = img.resize((nw, nh), Image.LANCZOS)
    left = (nw - width) // 2
    top = (nh - height) // 2
    return resized.crop((left, top, left + width, top + height))


def _round_icon(icon: Image.Image, size: int) -> Image.Image:
    big = icon.resize((size * 4, size * 4), Image.LANCZOS).convert("RGBA")
    mask = Image.new("L", (size * 4, size * 4), 0)
    from PIL import ImageDraw

    ImageDraw.Draw(mask).ellipse([0, 0, size * 4 - 1, size * 4 - 1], fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = big.resize((size, size), Image.LANCZOS)
    out.putalpha(mask)
    return out


def generate_android_icons(assets: Path, res: Path) -> list[str]:
    icon = Image.open(assets / "icon-only.png").convert("RGB")
    fg_src = Image.open(assets / "icon-foreground.png").convert("RGBA")
    bg_src = Image.open(assets / "icon-background.png").convert("RGBA")
    written: list[str] = []

    for density, size in ICON_SIZES.items():
        folder = res / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        icon.resize((size, size), Image.LANCZOS).save(folder / "ic_launcher.png", "PNG", optimize=True)
        _round_icon(icon, size).save(folder / "ic_launcher_round.png", "PNG", optimize=True)
        written += [f"mipmap-{density}/ic_launcher.png", f"mipmap-{density}/ic_launcher_round.png"]

    for density, size in FOREGROUND_SIZES.items():
        folder = res / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        fg_src.resize((size, size), Image.LANCZOS).save(folder / "ic_launcher_foreground.png", "PNG", optimize=True)
        bg_src.resize((size, size), Image.LANCZOS).convert("RGB").save(
            folder / "ic_launcher_background.png", "PNG", optimize=True
        )
        written += [f"mipmap-{density}/ic_launcher_foreground.png", f"mipmap-{density}/ic_launcher_background.png"]

    for name in ("ic_launcher.xml", "ic_launcher_round.xml"):
        target = res / "mipmap-anydpi-v26" / name
        write(target, ADAPTIVE_XML)
        written.append(f"mipmap-anydpi-v26/{name}")

    bg_rgb = bg_src.convert("RGB")
    for folder, (w, h) in SPLASH_SIZES.items():
        canvas = _cover(bg_rgb, w, h).convert("RGBA")
        emb_size = int(min(w, h) * 0.96)
        emb = fg_src.resize((emb_size, emb_size), Image.LANCZOS)
        canvas.alpha_composite(emb, ((w - emb_size) // 2, (h - emb_size) // 2))
        target = res / folder / "splash.png"
        target.parent.mkdir(parents=True, exist_ok=True)
        canvas.convert("RGB").save(target, "PNG", optimize=True)
        written.append(f"{folder}/splash.png")

    return written


# ------------------------------------------------------------------- main -----
def verify(android: Path) -> list[str]:
    problems: list[str] = []
    gradle = read(android / "app" / "build.gradle")
    for needle in (
        f'applicationId "{APP_ID}"',
        "signingConfig signingConfigs.release",
        "DRIFT_KEYSTORE_PATH",
        "minifyEnabled false",
    ):
        if needle not in gradle:
            problems.append(f"build.gradle missing {needle!r}")
    res = android / "app" / "src" / "main" / "res"
    for density in ICON_SIZES:
        for name in ("ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"):
            if not (res / f"mipmap-{density}" / name).exists():
                problems.append(f"missing mipmap-{density}/{name}")
    for folder in SPLASH_SIZES:
        if not (res / folder / "splash.png").exists():
            problems.append(f"missing {folder}/splash.png")
    manifest = read(android / "app" / "src" / "main" / "AndroidManifest.xml")
    if 'android:screenOrientation="sensorLandscape"' not in manifest:
        problems.append("AndroidManifest.xml is not locked to landscape")
    styles = read(res / "values" / "styles.xml")
    if (
        "android:windowFullscreen" not in styles
        or "shortEdges" not in styles
        or "windowLayoutInDisplayCutoutMode" not in styles
    ):
        problems.append("styles.xml does not enable immersive fullscreen")
    activity = read(
        android / "app" / "src" / "main" / "java" / Path(*APP_ID.split(".")) / "MainActivity.java"
    )
    for needle in (
        "enterImmersiveMode",
        "SYSTEM_UI_FLAG_IMMERSIVE_STICKY",
        "SYSTEM_UI_FLAG_FULLSCREEN",
        "FLAG_FULLSCREEN",
        "systemBars()",
        "statusBars()",
        "public void onResume()",
        "onWindowFocusChanged",
        "BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE",
    ):
        if needle not in activity:
            problems.append(f"MainActivity.java missing fullscreen hook {needle!r}")
    web = android / "app" / "src" / "main" / "assets" / "public"
    if not (web / "index.html").exists():
        problems.append("web bundle missing (run npx cap sync android before building)")
    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description="Configure the Capacitor Android project for Apex GP.")
    parser.add_argument("--android", default=str(ROOT / "android"), help="path to the Capacitor android project")
    parser.add_argument("--version-code", type=int, required=True, help="integer versionCode (must increase every release)")
    parser.add_argument("--version-name", required=True, help="human readable version, e.g. 1.0.12")
    parser.add_argument("--skip-icons", action="store_true", help="do not regenerate icons/splash")
    args = parser.parse_args()

    android = Path(args.android).resolve()
    if not (android / "app" / "build.gradle").exists():
        fail(f"{android} does not look like a Capacitor Android project (run `npx cap add android` first)")
    if args.version_code < 1:
        fail("--version-code must be a positive integer")

    missing_env = [
        name
        for name in ("DRIFT_KEYSTORE_PATH", "DRIFT_KEYSTORE_PASSWORD", "DRIFT_KEY_PASSWORD", "DRIFT_KEY_ALIAS")
        if not os.environ.get(name)
    ]
    if missing_env:
        fail("missing signing environment variable(s): " + ", ".join(missing_env))
    keystore = Path(os.environ["DRIFT_KEYSTORE_PATH"])
    if not keystore.exists() or keystore.stat().st_size < 1000:
        fail(f"keystore file missing or empty: {keystore}")

    patch_gradle(android / "app" / "build.gradle", args.version_code, args.version_name)
    patch_manifest(android / "app" / "src" / "main" / "AndroidManifest.xml")
    patch_strings(android / "app" / "src" / "main" / "res" / "values" / "strings.xml")
    res = android / "app" / "src" / "main" / "res"
    patch_colors(res)
    patch_styles(res)
    patch_main_activity(android)

    if not args.skip_icons:
        written = generate_android_icons(ROOT / "assets", res)
        print(f"Generated {len(written)} Android icon/splash resources with Pillow.")

    problems = verify(android)
    if problems:
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        return 1

    print(
        f"Android project configured: appId={APP_ID} versionName={args.version_name} "
        f"versionCode={args.version_code} (signed release, landscape, immersive fullscreen)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
