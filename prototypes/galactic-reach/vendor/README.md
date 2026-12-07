# Vendored libraries

Served from this site, never fetched from another one at play time.

| File | Library | Version | Licence | Source |
| --- | --- | --- | --- | --- |
| `modern-screenshot.js` | [modern-screenshot](https://github.com/qq15725/modern-screenshot) | 4.7.0 | MIT (`modern-screenshot.LICENSE`) | `dist/index.js` of the npm package, unchanged |

`modern-screenshot.js` draws the page into an image in the browser (an SVG `foreignObject`, so the browser renders the board's clip paths and inline SVG itself). **Report an issue** (`../report-issue.js`) loads it only when a player opens the report.

Check the file against the published package:

```sh
npm pack modern-screenshot@4.7.0   # integrity sha512-9YxN+ddPSMMlhylOv25VHzXrl9u67QRxoh7+SEewGtgUw7t6hHTrjptSDJUSne9oG4Xk/h2cwG15nIt4Hc9ujg==
tar -xOzf modern-screenshot-4.7.0.tgz package/dist/index.js | shasum -a 256
# bb36665889124a0b6e15f16045265737449c3bdcf2712cdb08af3cfa01563e2b, as modern-screenshot.js
```
