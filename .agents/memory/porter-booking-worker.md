---
name: Porter booking worker
description: Product decision for using the user's connected phone to prepare Porter bookings.
---

Run the Porter screen automation on the user's own Windows PC with the connected Android phone. Stop at Porter's review screen and leave the final booking action to a person. The goods-selection step may be skipped; treat a detected review screen as ready for manual review and never use a blind bottom-button fallback that could press Book. The user returns Porter to Home after completing the booking and before the next order. To restart an unbooked run, the user moves the order to Pending and accepts it again; do not reset a running or already-booked dispatch. If confirmation was tapped but the review screen cannot be verified, treat the phone state as ambiguous and do not automatically retry. Keep Borzo available behind an explicit provider setting.

When launching with `powershell.exe -File`, command-line values arrive as strings; passing `$false` to a `[bool]` parameter fails. Use a worker-only switch and force the boolean inside the script.

For merged bookings, preserve the order in which the admin selected orders as the Porter stop sequence. Orders from different delivery dates, schedule types, and time slots may be merged, but every stop must share one pickup sub-hub. A merge queues one Porter booking immediately, so the saved schedule does not delay dispatch. Returning any member of an unbooked merged route to Pending resets the whole route group to Pending so the route can be rebuilt as a unit.

Every Pending order must remain selectable for a Porter merge regardless of its Express flag or order type. Validate actual delivery and route requirements when the admin submits the merge, not by disabling the order checkbox.

**Why:** The user wants Porter merge eligibility to ignore order delivery dates and time slots. Porter uses one route and one phone booking for the group, so selected stops must still share the pickup sub-hub.

**How to apply:** Keep the ordered stop payload aligned with the selected order IDs. Validate a shared pickup sub-hub and valid delivery details before enqueueing, but do not compare delivery dates, schedule types, or time slots. Tell the admin that all selected stops queue together now. Reset all active members together when an unbooked merged dispatch returns to Pending.

**Why:** The user requires order selection to depend only on Pending status, so admins can compose a route from any pending order type and learn about route incompatibility when submitting.

**How to apply:** Keep Porter checkboxes enabled for every Pending order. Retain server-side checks for actual route creation and return a clear reason if the selected orders cannot be booked together.

**Why:** A multi-order selection must not silently fall through to an individual Accept action, which would start a single-stop run and leave the other selected orders pending.

**How to apply:** Block individual Accept while multiple Porter orders are selected, verify the merge response includes every selected order, and refuse to start a worker job unless its stop count matches its order count.

**Why:** Preview and production can share the Porter job database while API and Windows worker versions differ, allowing an old worker to claim a multi-stop job and reject its payload; a private Preview URL may also require Replit external-access authorization.

**How to apply:** Require an explicit compatible worker protocol before dispatching merged jobs. Update the API and Windows worker together, and do not direct this worker to a private Preview URL unless Replit external-access authorization is configured and supported by the worker.

**Why:** On the connected phone, the unlabeled plus button shares its row with the drop field; a stale absolute Y coordinate focused the field and opened the keyboard instead of opening Add Stops.

**How to apply:** Anchor the plus-button tap's vertical coordinate to the detected drop-field row, then verify Porter opened Add Stops before entering any stop details.

**Why:** Porter exposes separate text children and click parents for a location result; choosing the smallest node or an unscoped parent can hit the wrong component.

**How to apply:** Anchor the hierarchy to the active search field, select the first result's clickable node or bounded clickable ancestor below it, and verify recipient details before filling.

**Why:** The user wants the next queued process to resume automatically after Stop is confirmed, but stopping can leave the phone on a partial form. Keep human confirmation before the booking is submitted, manual Home return between successfully booked orders, and the Master Admin force-to-Pending recovery path.

**How to apply:** Preserve the human review stop and never automate the final booking tap. Normal status changes must continue blocking running or booked Porter jobs; only an explicit, confirmed Master Admin force-to-Pending action may cancel a running job, request worker shutdown, and reset its merged order group. A Stop action removes queued jobs; for running jobs, a Master Admin cancels the job and kills only its PowerShell automation process, leaving the worker and scrcpy connection active. Both Stop paths return every order in the job to Pending and clear its dispatch so the group can be merged again. After a running Stop, automatically resume queued work only after the worker acknowledges that the PowerShell process exited. The phone may still show a partial screen, so warn about this before Stop; keep manual Resume available if the worker acknowledgement fails. Keep booked jobs blocked and verify no booking was submitted before retrying.

**Why:** Porter can prefill saved address, recipient-name, or mobile values after a location is selected; each field must contain the current order's value rather than an appended old value. The scrcpy window can be minimized, so normal entry must not depend on foreground keyboard focus.

**How to apply:** Identify each editable field before tapping, then re-find the focused field or its stable resource ID after the keyboard changes the layout. Use ADB key/text input first to avoid restoring scrcpy or changing the host clipboard. Verify the exact value; if ADB cannot enter a character exactly, use the clipboard through native scrcpy Ctrl+A/Ctrl+V events, retry foreground activation, then return a previously minimized window to minimized state. Clear the host clipboard after this fallback and never log field contents.

**Why:** During active Porter troubleshooting, continuous non-Porter output and raw order snapshots obscure failure details and expose customer data.

**How to apply:** Keep the general API logger silent while this troubleshooting scope is active. Emit only dedicated Porter lifecycle diagnostics keyed by trace/job ID, using order references and coordinate-presence flags rather than addresses, phone numbers, or coordinate values.

**Why:** The user wants the phone workflow faster, but selecting a wrong location or proceeding on a partially loaded screen risks a wrong booking.

**How to apply:** Reduce fixed waits and redundant screen reads first. Keep complete-value checks, location-result verification, screen-transition checks, and the human review stop; do not shorten network-dependent timeouts merely to make the script appear faster.

**Address text rule:** Preserve printable punctuation and Unicode in delivery addresses, including characters such as `@`, `#`, `$`, quotes, and `&`. Keep the address as literal data through API validation, worker validation, and clipboard entry; do not build shell commands from it. Continue rejecting empty, overlong, and control-character values.

**Why:** The user requires valid addresses with symbols to reach Porter instead of failing worker validation.

**How to apply:** Keep address validation consistent across the API, Node worker, and PowerShell script. Pass values through argument arrays or JSON files between processes; when using ADB text entry, shell-quote the value and verify the exact focused-field text. Use literal clipboard text as the fallback, and update and restart the Windows worker whenever its validation changes.
