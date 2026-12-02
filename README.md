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

The Mac window uses one AppKit unified toolbar and native split-view items for the
Sidebar, Detail and Inspector. The Sidebar toggle and tracking separator remain
installed across collapse and expansion; the independent Detail lane holds the page
title, contextual actions, compact native search, grid/list selector and trailing
Inspector action. SwiftUI hosts the pane content and observes the window model. On
macOS 26 the native titlebar and scroll-edge material own the window appearance.
The PDF surface and quote editor share their session with the native toolbar; the
Website Catalogue reader convergence remains a separate task.

The Mac sidebar includes a local Profile with reading activity and saved-quote counts,
plus Library, Photo Album and Locations. Refresh lives in the View menu (Command-R)
and collection/location sidebar context menus, not the toolbar. Library and Photo Album
refresh the shared inventory across all locations; refreshing one location scans only
that folder. Profile is derived live from local records; an open PDF is not rescanned by
this command. Failed locations retain their last successful inventory.

- [App deployment and local development](DEPLOYMENT.md)
- [macOS and iPadOS Xcode project](native/PlatoNative.xcodeproj)

## Prepare a VPS folder for Plato

This example serves `/srv/plato-library` from `https://imkdir.com/plato-library/`. It assumes
Caddy terminates HTTPS for `imkdir.com` and the Plato web app is open at
`https://imkdiread.com`. Substitute the exact origin of your Plato web app if it runs
elsewhere.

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
  --htpasswd ~/.plato-webdav.htpasswd \
  --allow-origin https://imkdiread.com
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

Check the browser preflight and the authenticated folder listing. The first command should
return a successful response with `Access-Control-Allow-Origin: https://imkdiread.com` and allow
the requested method and headers. The second should return `207 Multi-Status` with an XML
directory listing. [WebDAV specification](https://www.rfc-editor.org/rfc/rfc4918.html#section-9.1)

```sh
curl -i -X OPTIONS \
  -H 'Origin: https://imkdiread.com' \
  -H 'Access-Control-Request-Method: PROPFIND' \
  -H 'Access-Control-Request-Headers: authorization,content-type,depth' \
  https://imkdir.com/plato-library/

curl -i -u plato-reader -X PROPFIND \
  -H 'Origin: https://imkdiread.com' \
  -H 'Depth: 1' \
  https://imkdir.com/plato-library/
```

In PlatoMac, open **Settings → Locations → VPS Folder**. On the web or iPad, open **Profile → Sources → VPS Folder**. Enter `https://imkdir.com/plato-library/`
with the trailing slash, the username `plato-reader`, and the password you created. The
address should serve the listing directly. On the web, credentials last for the current
tab session and you reconnect after reloading.
