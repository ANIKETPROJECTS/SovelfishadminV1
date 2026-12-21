---
name: Storefront payment lifecycle differs by source
description: Preserve FTN's legacy payment lifecycle and FTW pending, completed, and failed payment handling while showing completed as Paid in Admin.
---

## Rule
Treat FTN and FTW payment states separately. Keep FTN's existing paid-on-arrival behavior unchanged. FTW orders begin pending and remain on hold until verified payment; the storefront conditionally records its result only while pending and unexpired. A completed payment displays as Paid across Admin payment-status views without changing its stored status. Pending payments expire after ten minutes; failed payments stay visible for two minutes before API cleanup restores inventory and wallet funds with retry-safe guards. If an FTW update says unpaid while a positive total is fully covered by paidAmount and dueAmount is zero, normalize it to paid. In invoices, a paid status is authoritative over stale or missing paid/due amount fields: display the invoice total as paid and zero due. Payment auto-fixes must not overwrite pending or failed FTW records.

**Why:** A blanket assumption that all storefront orders are already paid can unlock FTW fulfillment too early or erase the failure signal needed for inventory recovery.

**How to apply:** When changing FT* payment callbacks, migrations, Admin payment logic, or invoice display, branch by order source instead of applying one payment lifecycle rule to all storefront orders. FTW checkout must write `completed` on verified success before expiry and retain `failed` until the API cleanup grace period ends. Normalize `completed` to Paid at the display/filter layer; normalize `unpaid` to `paid` only when the recorded paid amount covers the positive total and due is zero. When status is paid, derive invoice paid/due amounts from the displayed total rather than stale amount fields. Do not overwrite pending or failed states or hard-delete failed orders first.

## Admin COD collection
Show a **Mark paid** action for non-FTW COD orders with `paymentStatus: "unpaid"`. Confirm cash collection, record a cash payment, and set `paidAmount` to the order total with no remaining due. Keep FTW payment holds separate.

**Why:** Admins need to record cash collected for COD orders from the order list without changing the payment lifecycle of online FTW orders.

**How to apply:** Require both the unpaid status and COD mode, exclude FTW orders, confirm the collection before updating, and persist the payment entry and paid/due totals together.
