---
name: Porter booking worker
description: Product decision for using the user's connected phone to prepare Porter bookings.
---

Run the Porter screen automation on the user's own Windows PC with the connected Android phone. Stop at Porter's review screen and leave the final booking action to a person. If confirmation was tapped but the review screen cannot be verified, treat the phone state as ambiguous and do not automatically retry. Keep Borzo available behind an explicit provider setting.

When launching with `powershell.exe -File`, command-line values arrive as strings; passing `$false` to a `[bool]` parameter fails. Use a worker-only switch and force the boolean inside the script.

**Why:** The user asked for order details to be prefilled in the Porter app without using Porter's API, while keeping human confirmation before the booking is submitted. Retrying after an unverified confirmation can repeat a partially completed phone flow, and the `-File` argument conversion was confirmed by the user's Windows error.

**How to apply:** When changing the local worker, phone automation, or delivery-provider selection, preserve the human review stop, never automate the final booking tap, require an explicit phone check before retrying an ambiguous post-confirmation failure, and don't pass a Boolean value through `-File`.
