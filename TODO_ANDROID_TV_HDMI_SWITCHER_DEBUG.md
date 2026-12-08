# Android TV HDMI Switcher Debug Checklist

## Goal and Current Status

Prove that the Hisense Android TV can switch HDMI inputs without Alexa, then decide how a DumbTV tile on the Fire TV Stick would trigger it.

At preparation time, `adb devices -l` reported no connected devices. The commands below have not been tested on this Hisense TV or Fire TV Stick.

Run this checklist from **Bash on your laptop**. Share the reviewed outputs afterward.

**Only section 4 changes the selected TV input.** Other checks read device state. This checklist does not install apps, debloat devices, reset settings, or clear logs.

## 1. Connect and Identify Both Devices

Enable ADB debugging on the Stick and network debugging on the TV.

Use a trusted local network. Do not expose ADB to the internet. Authorize only your own computer.

Replace these placeholders with each device's actual ADB address and port before running the commands:

```bash
TV='TV_IP:TV_ADB_PORT'
STICK='STICK_IP:STICK_ADB_PORT'

command adb version
command adb connect "$TV"
command adb connect "$STICK"
command adb devices -l
```

**Stop unless both connections show `device`.** Resolve `unauthorized`, `offline`, or connection errors before continuing.

If the TV requires pairing, replace the pairing endpoint placeholder and run:

```bash
TV_PAIR='TV_IP:PAIRING_PORT'
command adb pair "$TV_PAIR"
```

Enter the pairing code locally when prompted. **Do not share the code.** Then connect using the separate connection port, not the pairing port.

Verify the targets:

```bash
printf '%s\n' '--- HISENSE TV ---'
command adb -s "$TV" shell getprop ro.product.model

printf '%s\n' '--- FIRE TV STICK ---'
command adb -s "$STICK" shell getprop ro.product.model
```

## 2. Collect Versions, Services, and Relevant Packages

Create a new private report folder:

```bash
REPORT=$(umask 077; command mktemp -d "$HOME/hdmi-debug.XXXXXX")
printf 'Report folder: %s\n' "$REPORT"
```

Collect both devices:

```bash
for label in tv stick; do
  if [ "$label" = tv ]; then
    target="$TV"
  else
    target="$STICK"
  fi

  {
    printf '%s\n' '--- DEVICE ---'
    command adb -s "$target" shell getprop ro.product.manufacturer
    command adb -s "$target" shell getprop ro.product.model
    command adb -s "$target" shell getprop ro.build.display.id
    command adb -s "$target" shell getprop ro.build.version.release
    command adb -s "$target" shell getprop ro.build.version.sdk

    printf '%s\n' '--- SERVICES ---'
    command adb -s "$target" shell dumpsys -l

    printf '%s\n' '--- DUMBTV VERSION AND USER STATE ---'
    command adb -s "$target" shell dumpsys -t 10 package tv.dumbtv.home |
      command awk '/versionName=|versionCode=|User [0-9][0-9]*:|Unable to find|Unknown package/'

    printf '%s\n' '--- INPUT AND CONTROL PACKAGES ---'
    command adb -s "$target" shell pm list packages |
      command awk 'tolower($0) ~ /hisense|dumbtv|devicecontrol|tvinput|source|tvservice|tvplayer|commonui|livetv|launcher/'

    printf '%s\n' '--- DISABLED PACKAGES ---'
    command adb -s "$target" shell pm list packages -d
  } > "$REPORT/$label-summary.txt" 2>&1
done

command cat "$REPORT/tv-summary.txt"
command cat "$REPORT/stick-summary.txt"
```

Include errors in what you share. Empty filtered output does not prove an app is absent.

## 3. Inspect the Hisense Input Services

Check `tv-summary.txt` for `tv_input` and `hdmi_control`.

Run each command **only if its service appears**:

```bash
command adb -s "$TV" shell dumpsys -t 10 tv_input \
  > "$REPORT/tv-input-before.txt" 2>&1
```

```bash
command adb -s "$TV" shell dumpsys -t 10 hdmi_control \
  > "$REPORT/tv-cec-before.txt" 2>&1
```

These may reveal input IDs, HDMI ports, connected devices, and CEC state. Vendor output varies **(unverified on your TV)**.

Do not guess input IDs or change CEC settings yet.

## 4. Test One HDMI Key

**This test changes the selected input and may interrupt what is playing.**

Use the TV remote to select a known starting input. Then request **HDMI 2 on the Hisense**, not the Stick:

```bash
command adb -s "$TV" shell date
command adb -s "$TV" shell input keyevent KEYCODE_TV_INPUT_HDMI_2
printf 'ADB exit status: %s\n' "$?"
```

Observe:

- Did the TV actually select HDMI 2?
- Did an input menu open instead?
- Did nothing happen?
- Did the command print an error?

**Exit status `0` alone does not prove switching.**

Other standard Android keys:

| Test              | Key name                  |
| ----------------- | ------------------------- |
| HDMI 1            | `KEYCODE_TV_INPUT_HDMI_1` |
| HDMI 3            | `KEYCODE_TV_INPUT_HDMI_3` |
| HDMI 4            | `KEYCODE_TV_INPUT_HDMI_4` |
| General input key | `KEYCODE_TV_INPUT`        |

Replace the key name in the command. **Test one at a time.** Return to the same starting input with the TV remote before each test.

Only test HDMI ports your TV has. Hisense firmware may ignore these standard keys **(unverified)**.

## 5. Capture Logs After Each Test

Run this block immediately after the HDMI 2 test:

```bash
PHASE='adb-hdmi2'

for label in tv stick; do
  if [ "$label" = tv ]; then
    target="$TV"
  else
    target="$STICK"
  fi

  command adb -s "$target" shell logcat \
    -b main -b system -d -t 2000 -v threadtime \
    > "$REPORT/$label-$PHASE-private-logcat.txt" 2>&1

  command awk '
    tolower($0) ~ /hdmi|cec|tvinput|inputservice|dumbtv|devicecontrol|securityexception|permission denial|unauthorized|offline|cannot connect|no devices/
  ' "$REPORT/$label-$PHASE-private-logcat.txt" \
    > "$REPORT/$label-$PHASE-filtered.txt"
done
```

Then:

1. Return to the same starting input.
2. Use your existing Alexa command: **"Switch to HDMI 2."**
3. Confirm whether it works.
4. Rerun the entire log block, replacing its first line with:

```bash
PHASE='alexa-hdmi2'
```

This compares the working Alexa path with the candidate ADB path. Logs are snapshots; nothing streams indefinitely or clears old entries.

## 6. Share the Results

Review files before sharing. Redact serials, MAC addresses, account identifiers, tokens, and unrelated personal content. Replace device addresses consistently with `<TV>` and `<STICK>`.

Share:

- `tv-summary.txt`
- `stick-summary.txt`
- `tv-input-before.txt`, if available
- `tv-cec-before.txt`, if available
- The four `*-filtered.txt` files
- Exact command errors
- The completed observation table below

| Action                      | Starting input | Requested input | Actual result |
| --------------------------- | -------------- | --------------- | ------------- |
| ADB HDMI 2 key              | TODO           | HDMI 2          | TODO          |
| Alexa command               | TODO           | HDMI 2          | TODO          |
| General input key, optional | TODO           | Input selection | TODO          |

**Keep `*-private-logcat.txt` files local.** If filtered logs miss the relevant event, narrow the next capture before sharing additional data.

## References

- [ADB](https://developer.android.com/tools/adb)
- [dumpsys](https://developer.android.com/tools/dumpsys)
- [Android key codes](https://developer.android.com/reference/android/view/KeyEvent)

Device behavior remains unverified until the tests above run on the actual Hisense TV and Fire TV Stick.
