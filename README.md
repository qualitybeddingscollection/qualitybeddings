# Quality Beddings Collection

A mobile-friendly static storefront for Quality Beddings Collection. The frontend is served by Render, the source is kept in GitHub, and Supabase provides customer authentication, product data, image storage, saved details, contact messages, and cash-on-delivery orders.

## Features

- Product catalog with search, category and size filters, and price sorting.
- KSh pricing with an approximate USD amount using the configured KSh 128 per USD rate.
- Shopping bag and account-required cash-on-delivery checkout.
- Customer sign-up/sign-in, password reset, order history, saved delivery details, and favourites.
- Admin catalog editing, stock and size pricing, order status management, and contact inbox.
- Dedicated mobile-friendly admin dashboard at `/admin.html`; upload the product photo you provide, enter the listing details, and publish it live.
- Supabase row-level security; order prices and stock are validated in a database function.
- Responsive layouts using the supplied brand logo and plum/gold styling.

## Connect Supabase

1. Create a Supabase project.
2. In the Supabase SQL Editor, run `supabase-schema.sql` once against the new project.
3. In `supabase-config.js`, set `supabaseUrl` and `supabaseAnonKey` using the project's **Project URL** and **anon/publishable key**. These are public browser values. Never put a `service_role` key in this file.
4. Set `whatsappNumber` to the international phone number using digits only (for example, `2547XXXXXXXX`), and review `deliveryNote` and `usdKshRate`. Customer support uses `qualitybeddingscollection@gmail.com`.
5. In Supabase Authentication settings, configure the site URL and allowed redirect URLs for the deployed Render URL. Include your local development URL if you will test locally.
6. Run `supabase-admin-setup.sql` once in the Supabase SQL Editor. It enables live product/order/message updates and a database-enforced, one-time administrator setup. If this project already has more than one admin role, the unique-admin index will fail; resolve the existing duplicate roles before retrying instead of deleting accounts blindly.
7. Open `/admin.html` and create the first administrator using `qualitybeddingscollection@gmail.com`. Verify the mailbox, then sign in with that account. The setup form disappears after the first admin is created, and the database will reject any second administrator. The one-time claim remains closed even if the admin role is later removed; do not delete or demote the owner without planning recovery.
8. Use the private bed icon beside the storefront wordmark or open `/admin.html`. Upload a product photo, enter its name/category/description and each size's price and stock, then publish. Photos go into the Supabase `product-images` bucket; the product and its sizes go live together after the database save succeeds.

`supabase-schema.sql` is intended for a fresh project and is not an upgrade/migration script. It creates row-level security policies, the public `product-images` storage bucket, and the functions used by checkout and admin order management. `supabase-admin-setup.sql` is a separate, idempotent setup script for the existing schema.

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render, create a **Static Site** connected to that repository, or use the included `render.yaml` Blueprint.
3. If creating it manually, set the publish directory to `.` (the repository root); no build command is required.
4. Deploy and add the resulting Render URL to Supabase Authentication's allowed redirect URLs.

This project has no custom server on Render: Supabase is the backend. `supabase-config.js` is delivered to every visitor, so it must contain only the public anon/publishable key. Supabase RLS and database functions protect customer and admin operations.

## Before launch

- Add real product names, descriptions, photos, size prices, and stock through the admin dashboard.
- Confirm delivery areas, fees, delivery estimates, returns/refund rules, and the customer support contact details.
- Publish a privacy notice and terms that explain the handling of customer account, contact, address, and order data.
- Configure production email delivery and test sign-up confirmation and password recovery links.
- Add spam protection/rate limiting for the public contact form before promoting the site broadly.
- Test a customer order, an out-of-stock attempt, a cancellation/restock, admin updates, and unauthorized access with separate customer/admin accounts.

## Local preview

Serve this directory as a static site from a local web server. Opening `index.html` directly as a `file://` URL may block JavaScript modules in the browser. Supabase is optional for the first visual preview; without credentials, the page clearly indicates that the live catalog and account features need configuration.
