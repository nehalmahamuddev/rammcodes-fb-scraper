# Isolate in a Dedicated Supabase Project

We chose to provision a new, dedicated Supabase project (`page-auto-poster`) rather than adding tables and storage buckets to the existing `goplay` project. Keeping schema, storage, and Auth users separate avoids accidental coupling or credential exposure between unrelated applications.
