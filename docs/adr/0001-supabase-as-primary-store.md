# Use Supabase Postgres and Storage as the Primary Store

We replaced the Git-committed `rammcodes_posts.xlsx` file as the primary data store with Supabase Postgres and Supabase Storage, generating `.xlsx` spreadsheets on demand from the dashboard. Committing a binary Excel file every 30 minutes causes Git bloat and merge conflicts, and Facebook CDN image URLs carry expiring signatures; mirroring media into Supabase Storage and storing rows in Postgres keeps both dashboard previews and delayed reposts reliable.
