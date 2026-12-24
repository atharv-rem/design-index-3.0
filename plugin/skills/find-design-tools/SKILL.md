---
name: find-design-tools
description: Find design resources in the Design Index directory, such as icon sets, fonts, colour tools, mockups, illustrations, UI component libraries, design inspiration and design tools. Use when someone asks for a design resource, wants options to compare, or wants an alternative to a design tool they know.
---

# Find design tools

Design Index is a hand-picked directory of design resources. Search it with the `design-index` server's two tools.

## Search

Call `search_design_tools` with a short `query` that contains only the design need. Leave out names, project details and anything else private.

| Someone wants | Query |
| :--- | :--- |
| A kind of resource | `free svg icons`, `serif font`, `animated react components` |
| Something like a tool they know | `alternatives to Mobbin` |
| One particular tool | its name or website |
| To browse a category | `fonts` |

- Set `category` only when the category is certain.
- Read `notes`: it says how the query was understood, for example a corrected typo.
- If nothing fits, search once more with fewer or more general words. If that fails too, say that Design Index has no match.

## Look closer

Call `get_design_tool` with a result's `id` when the person wants details, or when the short description is not enough to choose between results. There is no need to call it for every result.

## Answer

- Suggest the few results that fit best, and say why each one fits.
- Give the pricing when it is known. `free,paid` means there is a free and a paid version.
- Link to each tool's `website`, or to `best_page` when there is one.
- Licences are not part of the results. When the use is commercial, suggest checking the licence on the tool's website.
