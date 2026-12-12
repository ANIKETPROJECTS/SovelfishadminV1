# Porter phone worker (Windows)

The admin app queues accepted delivery orders. This worker runs on your PC, polls the CRM over outbound HTTPS, and uses ADB to fill the Porter app on your Android phone. It stops on Porter’s final review screen. **You must check the booking and press “Book 2 Wheeler” yourself.**

## One-time setup

1. Install Node.js 20 or newer on Windows.
2. Put `launcher.mjs`, `worker.mjs`, `payload-validation.mjs`, `start-launcher.vbs`, `porter.ps1`, and `porter_full.bat` in the Tools folder, for example `C:\Tools`.
3. Keep the `scrcpy` folder that contains `adb.exe`, for example `C:\Tools\scrcpy-win64-v5.0.1`.
4. Copy `.env.example` to `.env` in the Tools folder.
5. Edit `.env`:
   - `CRM_BASE_URL`: the HTTPS address of your published admin app, without `/api`. Publish the latest app/API before using merged jobs so the PC worker and Admin run compatible code. Replit Preview URLs can change and may require separate external-access authorization; this worker authenticates with `WORKER_TOKEN` and does not send a Replit external-access token.
   - `WORKER_TOKEN`: a long random value of at least 32 characters. On your PC, generate one in PowerShell:

     ```powershell
     node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
     ```

     Put the **same value** in Replit Secrets as `WORKER_TOKEN` and in this local `.env` file. Never paste it into chat or commit `.env`.
6. Optionally set `SCRCPY_FOLDER` in `.env` as a local fallback. In **Master Admin → Porter Setup**, save both the scrcpy folder and the Tools folder containing `worker.mjs`.
7. Enable **Wireless debugging** on the phone. If this PC was paired before and the phone is still reachable on the same network, the saved ADB connection should be reused. Otherwise, pair and connect once with `adb pair` and `adb connect`.
8. Start the launcher once without opening a console:

   ```powershell
   wscript.exe "C:\Tools\start-launcher.vbs"
   ```

The launcher makes outbound HTTPS requests only. It stays available and starts `worker.mjs` when **Connect Mobile** is clicked; the worker remains running while the phone connection is active. **Stop connection** closes scrcpy and then the worker. Stopping one running order terminates only its PowerShell automation process, keeps the worker and scrcpy connection active, and pauses the order queue until the worker confirms the automation stopped, a Master Admin returns Porter to Home, and **Resume queue** is chosen in Porter Setup. The Command Prompt is hidden. You can minimize the scrcpy window while jobs run; restore it to inspect the final review screen. The worker checks phone reachability every few seconds and does not print customer names, phone numbers, addresses, coordinates, or the token. Keep the Porter app on its Home screen before each booking job. If the phone disconnects, reconnect it and use the Retry button shown on the order.

## Start it automatically when Windows signs in

1. Open **Task Scheduler** → **Create Task**.
2. On **General**, choose your Windows account and select **Run only when user is logged on**. This lets the visible scrcpy window appear in your desktop session.
3. On **Triggers**, add **At log on**.
4. On **Actions**, choose **Start a program**:
   - Program: `C:\Windows\System32\wscript.exe`.
   - Arguments: the full path to `start-launcher.vbs`, for example `C:\Tools\start-launcher.vbs`.
   - Start in: `C:\Tools`.
5. Save the task. The launcher stays running in the background; it starts and stops the worker when the admin connection is started or stopped. The PC must be awake and online, Wireless debugging must remain connected, and Porter must be on its Home screen when an order is processed.

## Safety and recovery

- The worker validates the payload again and passes each PowerShell parameter as a separate process argument. For ADB text entry, it single-quote escapes the value for Android's shell and verifies the exact focused-field value before continuing. Address punctuation and symbols are preserved as literal text.
- Worker logs show timestamped UI waits, screen matches, slow screen-read and tap timings, touch coordinates, text-field names (never their values), ADB status, color checks, script exit code, and retry decision. Customer name, phone, address, and delivery coordinates are redacted.
- **Porter Setup** saves both the scrcpy folder and the Tools folder in the app database until a Master Admin changes or clears them. The worker validates that the scrcpy folder contains `adb.exe` and `scrcpy.exe`, then launches scrcpy with `--max-fps=60 --max-size=1000 --video-bit-rate=2M --video-codec=h264 --video-buffer=0` from a hidden Command Prompt. The phone-mirroring window stays open for monitoring and may be minimized while jobs run. **Stop connection** closes the scrcpy window and the worker; the launcher remains running for the next request. The saved ADB pairing remains available.
- Drop coordinates and recipient details are entered through ADB first, so ordinary text and common symbols do not require scrcpy to be restored or the Windows clipboard to change. The worker verifies the exact focused-field value before continuing. If Android cannot enter a character exactly (for example, some Unicode text), it falls back to the Windows clipboard and scrcpy; a minimized window is restored only for that fallback and minimized again afterward. Keep the trusted phone connected because clipboard fallback transfers the text to Android. The worker selects a location only after verifying the complete coordinates and stops if the selected suggestion or recipient-details screen cannot be confirmed.
- Vehicle, option, and goods taps no longer add fixed post-tap delays; the next screen or selection check determines when to continue. After Proceed, the worker detects whether Porter opened Choose Goods Type, the goods list, or Review Booking directly. A direct Review Booking transition is reported as ready for manual review. If the screen is ambiguous, the worker stops without tapping a bottom button. On the goods path it verifies the selected row and visible Confirm control before proceeding. It never taps Book 2 Wheeler.
- A safe failure before tapping 2 Wheeler gets at most one automatic retry. After the phone flow starts, failures are not auto-retried; return Porter to Home before using the CRM Retry button. A timeout is never retried automatically. After stopping a running job, return the phone to Home, verify no booking was submitted, and use **Resume queue** to allow other queued jobs to run without reconnecting.
- The script never presses the final **Book 2 Wheeler** button. Only press it after checking the Porter screen.
- The worker uses a one-second idle poll interval. The phone flow uses shorter UI polling intervals and avoids repeated hierarchy reads where one checked screen is sufficient; it keeps the location, text, screen-transition, and final-review checks.
- To restart an unbooked Porter run, set the order back to **Pending** and accept it again; the previous dispatch state is cleared and a fresh job is queued. The reset is refused while a worker is running or after a booking is marked booked.
- To merge orders, select at least two pending orders in **Orders** and click **Queue merged Porter booking**. Individual **Accept** is blocked while multiple orders are selected. The orders must share a sub-hub and delivery window and must be delivery orders with valid saved details. The worker adds one stop per selected order, then uses the same vehicle and review flow as a single order.
- After updating this project, copy `worker.mjs`, `payload-validation.mjs`, and `porter.ps1` into the Windows Tools folder and restart the local Porter worker before using bookings. This installs symbol-preserving address validation along with the worker's latest safety and queue-handling updates.
- If the admin order says **Phone not connected**, reconnect with `adb connect IP:PORT`, make sure the device state is `device`, then click **Retry**.
- If a merged Porter job fails with the bare message **Missing delivery coordinates**, the phone worker may be reaching an older API that does not understand multi-stop payloads. Publish the latest app/API, keep `CRM_BASE_URL` on the published URL, then retry the existing merged job. That message does not necessarily mean the selected orders lack coordinates.
- To switch back to Borzo, set the Replit environment variable `DELIVERY_PROVIDER=borzo` and restart the API workflow. The default when unset is `porter`.

## Sharing diagnostic logs

- In the browser, open Developer Tools → **Console** and copy the `[Porter][Browser]` lines around Accept, Retry, and each job status change.
- The launcher saves worker output to `porter-worker.log` in the configured Tools folder. Copy the lines from the job claim through its final result.
- If the worker does not start, check `porter-launcher.log` in the folder where `launcher.mjs` is installed.
- Do not share `.env`, the `WORKER_TOKEN`, or screenshots showing customer details. The worker redacts customer values from its logs.

## Required Replit setting

- Secret: `WORKER_TOKEN` — the same random value as the local `.env`.
- Optional environment variable: `DELIVERY_PROVIDER=porter` (default) or `borzo`.
- After saving `WORKER_TOKEN`, restart the **Start API** workflow so the API loads it.
