# Stillroom

Stillroom is a local, invitation-only photo and video library. The owner manages the collection and can share it with up to ten guests. Guests sign in to browse and play shared media.

## Start locally

1. Install Node.js 24 or newer and open a terminal in this folder.
2. Copy `.env.example` to `.env` if you want to choose the first owner's email and password.
3. Run `npm start`.
4. Open [http://127.0.0.1:4321](http://127.0.0.1:4321). If you skipped the optional configuration, use `owner@stillroom.test` and the generated password printed on first launch. Save that password somewhere safe. Editing the configuration after first launch does not change an existing owner account.

The app uses built-in Node.js modules, SQLite, and local files. It starts with an empty collection. Run `npm test` to check access, upload recovery, byte-range playback, and backup restoration. Local data goes into `.data/` by default.

## Use the library

- **Home** shows unfinished videos first, then reels, new videos, Watch later, each collection and photos. **Reels** plays all videos in a new random order each time, and recently shown ones come later. Reels opened from a collection, playlist or search keep that order.
- **Names and buttons hide** while a reel or photo is showing. Tap, press OK or move the mouse to see them. The switch is under **Account**, in **More** beside a reel, and on the H key.
- **On a TV or projector**, everything works with the arrows, OK and Back. Left and Right always skip in a video, and holding the button skips faster. Some remotes move a pointer instead, which also works. If a TV shows the phone layout, open **Account → Layout → TV** or add `?tv=1` to the address. **Account** also shows which button the remote last sent.
- **Sign in a TV** with the code or QR code on its screen. Approve it on a signed-in phone under **Account → Sign in a TV**. Codes work once and end after ten minutes. Remembered devices stay signed in while they are used at least every 30 days.
- **On a phone**, double tap the sides of a video to skip, hold for double speed, and pull down to keep the video playing in the corner. Add Stillroom to the Home Screen to open it like an app.
- **On a computer**, use J, K and L to skip and pause, F for full screen, M for sound, N and P for next and previous, and 0 to 9 to jump.
- **Library** filters by type, sorts, and shows Watch later and History for each person. The owner can select several items at once, group them in collections, build playlists in any order, and mark favourites.
- **Previews** are made in the owner's browser during upload. For older items they are made the next time the owner opens Stillroom on a phone or computer. They are private and stored next to the originals.
- **Very large videos**, such as 4K, get a lighter 1080p H.264 version that phones, TVs and browsers can play without stutter. The owner's browser makes it on a computer with a current Chrome, Edge or Safari, after an upload or the next time Stillroom is open. The original stays, and **Playback → Quality** can play it. Both count towards storage. The conversion uses [Mediabunny](https://mediabunny.dev), licensed under MPL-2.0.
- **Manage** opens storage, uploads, guests and Trash. Guest links work once and end after seven days. Pending links and active guests share ten places. Removing access signs the guest out.
- Formats are JPG, PNG, WebP, GIF, MP4, MOV and WebM, up to 4 GiB each. HEIC photos are converted to JPG when the browser can open them, as Safari can. Whether a video plays depends on its codec and the device. H.264 in MP4 works almost everywhere.

## Free-tier protection

The owner can see available storage in **Library** and in the upload dialog. Stillroom uses a fixed **9 GB** ceiling and reserves the full size of each new upload before accepting any bytes. Completed files, Trash, and unfinished reservations all count. Cancel an unfinished upload or permanently delete a trashed file to free space. The backup restore command also respects the limit.

The meter measures this Stillroom library. When connecting R2, keep the bucket on Standard storage and route all writes through the server-side admission check. Cloudflare's free allowance applies at the account level. Other buckets, direct writes, and request charges are tracked separately in Cloudflare billing.

## Back up and restore

Stop the local app before exporting or restoring its data. Use a separate disk or location for important originals.

```sh
npm run backup -- export /path/to/new-backup-folder
npm run backup -- restore /path/to/existing-backup-folder
```

The backup includes the originals currently in the library, their titles and descriptions, collection assignments, and the owner's favourites. Start the app after restoring to browse the recovered collection. Older media backups still restore. Playlists, watch history and previews are not part of the backup. Owner credentials and guest invitations are managed separately from this media backup.

### Back up the hosted library

Run this from the Stillroom checkout in an interactive terminal on a computer with Node.js 24 or newer. The command keeps your owner email and password hidden as you enter them.

```sh
npm run backup -- export-hosted /path/to/new-backup-folder
```

Choose a new folder on a drive you control. The export downloads each original in the active library, records its SHA-256 checksum, and saves the catalog with collections, descriptions, and favourites. Items in Trash can be restored to the active library before export. The download uses the normal authenticated, metered R2 read path.

To verify the backup, set `STILLROOM_DATA_DIR` to a new local directory and restore into it. Start the local app with the same data directory. Set local owner credentials before first launch as described in [Start locally](#start-locally), or use the password printed at first launch.

```sh
STILLROOM_DATA_DIR=/path/to/new-restore-folder npm run backup -- restore /path/to/backup-folder
STILLROOM_DATA_DIR=/path/to/new-restore-folder npm start
```

The restore verifies every original's size, format, and checksum before making the new library available. Keep the backup folder intact so the catalog and originals stay together. Credentials and invitation links are managed separately.

## Hosted sign-in preview

The [Stillroom preview](https://stillroom-pilot.zubaerahmed13.workers.dev/) supports owner setup, password sign-in, shared collections, and guest invitations and revocation. The owner activates their account through a one-use setup link. Returning guests use their existing hosted password when redeeming a fresh invitation.

The Cloudflare Worker serves the same interface as the local app. Supabase Auth checks passwords. Postgres stores membership and checks each Stillroom session against the current invitation status. The bridge shared key belongs in a Worker secret, with its SHA-256 digest registered in the database and configured in the Supabase Edge Function. The Supabase service role key stays in the Edge Function. Use a dedicated Supabase project because the enrollment trigger enforces invitation-only creation on its Auth user table.

Run `npm install` once, then `npm run bundle` to prepare the Worker modules. Browser code is combined and rewritten for older TV browsers. Publish in this order: the database migration, the `stillroom-bridge` Edge Function (replace `__STILLROOM_BRIDGE_SHA256__` or set the `STILLROOM_BRIDGE_SHA256` secret), then the Worker. The migration only adds to the schema, so the previous Worker keeps working with it.

Run `npm test` for local tests. The rollback-only check in `supabase/tests/hosted_access.sql` requires an empty Stillroom project. It covers deferred enrollment, invitation reuse and expiry rules, the guest cap, and revocation.

### Recover hosted owner access

This is a project administrator procedure. Identify the owner in the dedicated Stillroom Supabase project by querying `select id from stillroom_private.members where role = 'owner';`. Confirm the same UUID under Authentication → Users. From a trusted administrator environment, reset that user's password with Supabase Auth's server-only `auth.admin.updateUserById(ownerId, { password })` method. [Supabase Auth admin reference](https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid)

After the password change, clear the owner's existing Stillroom sessions in the SQL editor. Substitute the verified UUID before running the transaction.

```sql
begin;
select pg_advisory_xact_lock(216401, 1);
delete from stillroom_private.sessions s using stillroom_private.members m
where s.member_id = m.id and m.role = 'owner' and m.id = '<verified-owner-uuid>';
commit;
```

Check that a previous session is denied. Sign in with the replacement password and confirm the existing library and settings are visible.

## Private R2 media pilot

Hosted transfer requires the private Standard R2 bucket as the Worker’s `MEDIA` binding and `STILLROOM_MEDIA_ENABLED=true`. Keep the switch off until the database migration is applied, the account-wide billing settings are checked, and the pilot is ready for synthetic files.

Postgres reserves each file’s full size before the Worker sends a part to R2. Published files, Trash and unfinished uploads share the 9 GB limit. Cleanup releases a reservation only after R2 confirms deletion. The Worker uses 8 MiB parts, and the browser checks the full file before reusing an upload reservation. Playback uses the current Stillroom session for every request, including video seeks.

Manage shows the storage total and the rolling request counters. The caps are 100,000 Class A attempts and 1,000,000 Class B attempts over the previous 32 days, rounded conservatively to the hour. Stillroom tracks calls it initiates. Check account-wide usage separately for other bucket or direct API activity. Run `supabase/tests/private_media.sql` against an empty media catalog with an owner configured to check the ledger with temporary lower caps. The check rolls back its fixtures and does not write to R2.
