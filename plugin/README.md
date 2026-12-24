# Design Index

Find design resources without leaving your conversation. This plugin lets Claude search [Design Index](https://designindex.xyz), a hand-picked directory of icon sets, fonts, colour tools, mockups, illustrations, UI component libraries, design inspiration and design tools.

It is free and read-only, and needs no account or sign-in.

## How to use it

Ask in plain words. For example:

- "Find free SVG icon sets for a dashboard."
- "What are some good alternatives to Mobbin?"
- "I need a serif font for a magazine site. Compare a few options."
- "Show me animated React component libraries, and tell me which are free."

## What's inside

- **Design Index server** (`https://mcp.designindex.xyz/mcp`) with two read-only tools: `search_design_tools` finds resources, and `get_design_tool` gets the full write-up of one.
- **find-design-tools skill**, which tells Claude when to search and how to phrase a search.

The plugin runs no code on your computer.

## What data it sends

When Claude uses the plugin, it sends the search words, an optional category and result limit, or the id of a tool to the Design Index server. It does not send your files or the rest of your conversation.

The server does not write search words to its logs. It logs the number of matches and which tool was opened. Google Cloud, which hosts it, also records standard request details such as the IP address and the program that made the request. These are used to keep the server running and to stop abuse.

Links to tools carry tags (`utm_source` and similar) that tell the tool's website the visit came from Design Index. Read the [privacy policy](https://designindex.xyz/privacy) for the details.

## If something doesn't work

- **No results:** use fewer or more general words, such as "icons" instead of a long sentence.
- **"Too many requests":** wait a minute and try again.
- **The server doesn't connect:** check that `https://mcp.designindex.xyz` isn't blocked on your network, then reconnect it.

More help is in the [documentation](https://designindex.xyz/mcp). For questions, problems or security reports, use the [feedback form](https://designindex.xyz/feedback).

## License

AGPL-3.0-only. See `LICENSE`.
