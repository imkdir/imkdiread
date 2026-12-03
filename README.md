# Plato

Plato is a PDF reader for the web, macOS, and iPadOS. Personal folders supply books to
**Library** and images to **Photo Album**.

PlatoMac opens its own local library without a Plato account or account server. Manage
folders under **Plato → Settings → Locations** and optionally save a personal Gemini
API key under **Plugins → Gemini API**. Gemini requests are not wired up in this shell milestone.
The Mac library retains source references, discovered file paths, reading positions and
quotes in its application-support SQLite database. If a previous local account library
exists, Locations offers an explicit copy into an empty local library; the legacy
records remain intact. The web and iPad clients still use the existing account flow.

The Mac shell is a source port of Astro's December 2, 2026 AppKit shell
(`astro-social-projection-transport-closure-replacement.tar.gz`, SHA-256
`3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e`).
The transplanted toolbar reconciler, native frame policies, inspector resize floor,
sidebar viewport, rescan animation, and header-promotion code retain their original
ownership boundaries. Plato's root and renderer bind those policies to the local
library model and existing reader. SwiftUI retains the Window and Settings scenes;
no Astro video, account, or catalogue services are included. Search itself is
centered in the native toolbar; the grid header promotes into the toolbar on scroll.
The native list, empty states, and older macOS fallback use a toolbar title. On
macOS 26 the system owns Liquid Glass and scroll-edge materials.

The sidebar uses Astro's persistent bottom Profile area and contextual rescan action,
with Library, Photo Album, Reading and Locations above. Refresh is also accessible
through the View menu (Command-R) and collection/location context menus. Library
and Photo Album refresh the shared inventory across all locations; a Location refresh
scans only that folder. Profile and the PDF reader have no refresh command. Failed
locations retain their last successful inventory. The PDF surface and quote editor
continue to share their session; Website Catalogue reader convergence remains Task 02.

- [App deployment and local development](DEPLOYMENT.md)
- [macOS and iPadOS Xcode project](native/PlatoNative.xcodeproj)

## Photo Album

Built-in Photo Album wallpapers are stored in `backend/public/imgs/screensavers/`
(or `/srv/imkdiread/shared/public/imgs/screensavers/` in production deployments).
On backend startup (or when running `npm run photos:seed --prefix backend`), Plato
automatically seeds the starter photos from `backend/app/assets/builtin-photos/` into
`backend/public/imgs/screensavers/` whenever that folder contains no images, so every
profile starts with home screen wallpapers instead of a blank screen.

- **Built-in photos:** Every profile automatically includes the built-in photos from
  `backend/public/imgs/screensavers/` in its Photo Album. Any user can remove a built-in
  photo from their own album without affecting other profiles or deleting the shared file.
- **Personal photos:** Photos uploaded by a user are stored privately in SQLite and can
  only be viewed and deleted by that user.
- **Home wallpaper:** Clicking a photo in **Photo Album** while on the home page rotates
  the home page wallpaper to that image; on other pages, clicking a photo opens the viewer.

## Prepare a VPS folder for Plato

This example serves `/srv/plato-library` to PlatoMac and PlatoPad from
`https://imkdir.com/plato-library/`. It assumes Caddy terminates HTTPS for `imkdir.com`.

### Start a read-only WebDAV service

Install [rclone](https://rclone.org/install/) and the [htpasswd utility](https://httpd.apache.org/docs/2.4/programs/htpasswd.html)
(`apache2-utils` on Debian and Ubuntu). Run these commands as a dedicated service user with
read access to the selected PDF and photo folder.

```sh
umask 077
htpasswd -cB ~/.plato-webdav.htpasswd plato-reader

rclone serve webdav /srv/plato-library \
  --addr 127.0.0.1:8787 \
  --baseurl /plato-library \
  --read-only \
  --htpasswd ~/.plato-webdav.htpasswd
```

Choose a separate library password when prompted. Use `-c` only when creating the password file.
After verifying the connection, run rclone under systemd so the source survives a reboot. Use
the absolute path to the password file in the service configuration. [rclone WebDAV reference](https://rclone.org/commands/rclone_serve_webdav/)

### Add the HTTPS route

Add this to the existing `imkdir.com` Caddy site block. Keep the prefix in the upstream request
so rclone can generate folder links under `/plato-library/`. If your Caddyfile uses a top-level
`try_files` rule to rewrite requests to `index.html`, move that rule into the site's fallback
`handle` block. [Caddy routing reference](https://caddyserver.com/docs/caddyfile/directives/handle)

```caddy
handle /plato-library/* {
    reverse_proxy 127.0.0.1:8787
}
```

### Verify and connect

Check the authenticated folder listing. Expect `207 Multi-Status` with an XML directory
listing. [WebDAV specification](https://www.rfc-editor.org/rfc/rfc4918.html#section-9.1)

```sh
curl -i -u plato-reader -X PROPFIND \
  -H 'Depth: 1' \
  https://imkdir.com/plato-library/
```

In PlatoMac, open **Settings → Locations → VPS Folder**. On iPad, open **Profile → Sources → VPS Folder**.
Enter `https://imkdir.com/plato-library/` with the trailing slash, the username `plato-reader`,
and the password you created. The address should serve the listing directly.
