# PixelBoard preferences

## Back up and restore preferences

Use Android Debug Bridge (ADB) to transfer PixelBoard's app data between devices.

Find the PixelBoard package name:

```bash
adb shell pm list packages | grep -i pixelboard
```

Expected package:

```text
package:com.akshaykadam.pixelboard
```

On the source device, create a backup without including the APK:

```bash
adb backup -noapk -f pixelboard-prefs.ab com.akshaykadam.pixelboard
```

On the target device, install PixelBoard, then restore the backup:

```bash
adb restore pixelboard-prefs.ab
```

Tap **Restore my data** on the target device when prompted. Then force-stop and reopen PixelBoard:

```bash
adb shell am force-stop com.akshaykadam.pixelboard
```

Verify the transfer by opening any text field, tapping the PixelBoard gear icon, and confirming that the custom settings and preferences match the source device.
