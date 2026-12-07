# Porter phone worker (Windows)

The admin app queues accepted delivery orders. This worker runs on your PC, polls the CRM over outbound HTTPS, and uses ADB to fill the Porter app on your Android phone. It stops on Porter’s final review screen. **You must check the booking and press “Book 2 Wheeler” yourself.**

## One-time setup

1. Install Node.js 20 or newer on Windows.
2. Put `worker.mjs`, `porter.ps1`, and `porter_full.bat` in a folder such as `C:\Tools\porter-worker`.
3. Keep the `scrcpy` folder that contains `adb.exe`, for example `C:\Tools\scrcpy-win64-v5.0.1`.
4. Copy `.env.example` to `.env` in the `porter-worker` folder.
5. Edit `.env`:
   - `CRM_BASE_URL`: the HTTPS address of your admin app, without `/api`. Use the published app URL for routine use; a development preview URL can change.
   - `WORKER_TOKEN`: a long random value of at least 32 characters. On your PC, generate one in PowerShell:

     ```powershell
     node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
     ```

     Put the **same value** in Replit Secrets as `WORKER_TOKEN` and in this local `.env` file. Never paste it into chat or commit `.env`.
6. Optionally set `SCRCPY_FOLDER` in `.env` as a local fallback. You can also enter this folder in **Master Admin → Porter Setup**.
7. Enable **Wireless debugging** on the phone. If this PC was paired before and the phone is still reachable on the same network, the saved ADB connection should be reused. Otherwise, pair and connect once with `adb pair` and `adb connect`.
8. From the worker folder, start it:

   ```powershell
   node .\worker.mjs
   ```

The worker checks for setup requests and jobs about every three seconds. It checks ADB phone reachability every few seconds while scrcpy is active and reports a lost connection to the admin page. It does not open a listener on your PC and does not print customer names, phone numbers, addresses, coordinates, or the token. If no scrcpy folder is configured, the worker stays online and waits for **Porter Setup**. Keep the Porter app on its Home screen before each booking job. If the phone disconnects, reconnect it and use the Retry button shown on the order.

## Start it automatically when Windows signs in

1. Open **Task Scheduler** → **Create Task**.
2. On **General**, choose your Windows account and select **Run only when user is logged on**.
3. On **Triggers**, add **At log on**.
4. On **Actions**, choose **Start a program**:
   - Program: the full path to `node.exe` (find it with `where.exe node`).
   - Arguments: the full path to `worker.mjs`, for example `C:\Tools\porter-worker\worker.mjs`.
   - Start in: `C:\Tools\porter-worker`.
5. Save the task. The PC must be awake and online, Wireless debugging must remain connected, and Porter must be on its Home screen when an order is processed.

## Safety and recovery

- The worker validates the payload again and passes each PowerShell parameter as a separate process argument; it does not build a shell command from customer text.
- The PowerShell window shows timestamped UI waits, screen matches, touch coordinates, text-field names (never their values), ADB status, color checks, script exit code, and retry decision. Customer name, phone, address, and delivery coordinates are redacted.
- **Porter Setup** saves the scrcpy folder in the app database until a Master Admin changes or clears it. The **Save location** button saves it without connecting; **Connect Mobile** also saves the current path. The worker validates that the folder contains `adb.exe` and `scrcpy.exe`, then runs `scrcpy --no-window` from a hidden Command Prompt, so neither a console nor a phone-mirroring window pops up. **Stop connection** terminates that worker-started process tree; it keeps the saved ADB pairing available for later booking automation. The worker reports a failed connection check so the page can show **Connection stopped. Please try again.**
- Drop coordinates are typed one character at a time with a fixed 100 ms interval, verified against the visible search-field text, and followed by a wait for an actual suggestion row. If it cannot verify the coordinates, suggestion, or recipient-details screen, it stops before typing customer details. Other form entry speeds are unchanged.
- Vehicle, option, and goods taps no longer add fixed post-tap delays; the next screen or selection check determines when to continue. The script still verifies the selected goods row, Confirm enabled state, and final review screen before stopping.
- A safe failure before tapping 2 Wheeler gets at most one automatic retry. After the phone flow starts, failures are not auto-retried; return Porter to Home before using the CRM Retry button. A timeout is never retried automatically.
- The script never presses the final **Book 2 Wheeler** button. Only press it after checking the Porter screen.
- If the admin order says **Phone not connected**, reconnect with `adb connect IP:PORT`, make sure the device state is `device`, then click **Retry**.
- To switch back to Borzo, set the Replit environment variable `DELIVERY_PROVIDER=borzo` and restart the API workflow. The default when unset is `porter`.

## Sharing diagnostic logs

- In the browser, open Developer Tools → **Console** and copy the `[Porter][Browser]` lines around Accept, Retry, and each job status change.
- In PowerShell, copy the timestamped output from the job claim through its final result.
- Do not share `.env`, the `WORKER_TOKEN`, or screenshots showing customer details. The worker redacts customer values from its PowerShell output.

## Required Replit setting

- Secret: `WORKER_TOKEN` — the same random value as the local `.env`.
- Optional environment variable: `DELIVERY_PROVIDER=porter` (default) or `borzo`.
- After saving `WORKER_TOKEN`, restart the **Start API** workflow so the API loads it.
