# Fonts for the share card

The picture made for Stories and Status (`/share/<username>`) is drawn on the server, so it needs
its own copies of the two typefaces the site uses. Only the Latin subset is bundled.

- Inter 400 and 500, from `@fontsource/inter`
- Newsreader 400 and 400 italic, from `@fontsource/newsreader`

Both are licensed under the SIL Open Font License 1.1, which allows bundling and use in a product.
Names that need other scripts are shown as the username instead (see `drawable` in
`src/lib/share.ts`).
