# Line Market Stock Chart

Line Market is an interactive stock chart application with selectable historical
ranges, high-resolution price plotting, and technical moving-average overlays.

## Live application

[Open Line Market](https://line-market-terminal.tjoafamily.chatgpt.site)

## Features

- Search by stock symbol
- Time ranges from one day through all available history
- Latest closing price synchronized across every range
- 50-day and 200-day simple moving averages
- Purple highlighting where the moving averages overlap
- Open, high, low, median, and close observations for long-range charts
- Responsive desktop and mobile layout

## Local development

Requires Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

Then open the local URL shown in the terminal.

## Production build

```bash
npm run build
```

The application uses Next.js-compatible routes through vinext and retrieves
historical market data on the server.

## Disclaimer

Prices may be delayed. This application is for informational purposes only and
does not provide investment advice.
