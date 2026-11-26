![How to post a recipe · كيف تنشر وصفة]({{img:guide_banner}})

# Welcome to the Kitchen 👩‍🍳

This thread is our house style guide **and** a live demo. Everything below is written in the forum's own Markdown, so whatever you see here you can use in your own posts: press **Quote** under this post to get its source in the reply box, or try any snippet in the editor's **Preview** tab. English and Arabic are both at home here: اكتبوا بالعربية أو بالإنجليزية أو بالاثنتين معًا، والمنتدى يضبط اتجاه النص تلقائيًا.

## 1. Pick the right post type

| Type | Use it for | Extra details |
| :--- | :--- | :---: |
| 📖 **Recipe** | a dish you have cooked yourself, start to finish | ✅ |
| 💬 Discussion | techniques, equipment, "what should I make with…?" | — |
| ❓ Question | one problem with one best answer, which you can accept | — |

A **Recipe** asks for a few details: the cuisine, prep time, servings, difficulty, whether it is vegetarian, where it came from, when you first cooked it, what to serve it with, and your notes. They appear in a tidy box under your post, so readers can tell at a glance whether your dish fits their evening. [The weeknight shakshuka](/t/kitchen/cook_shakshuka) is a complete example, and [مقلوبة سلمى](/t/kitchen/cook_maqluba) is one in Arabic.

## 2. A recipe skeleton you can copy

Paste this into a new Recipe and fill in the blanks:

```
## Ingredients

#### For the sauce
- 2 tbsp olive oil
- 1 onion, thinly sliced

## Method

1. Heat the oil over medium heat.
2. Add the onion and a pinch of salt.

> **Tip:** one sentence that saves people from your mistakes.
```

That is `##` for the big sections, `###` for the parts of the method and `####` for small groups like "For the sauce". This post uses all four levels, from the `#` at the top down to the `####` headings below, so you can see how each one looks.

## 3. Text styles

### Emphasis

- **Bold** (`**bold**`) for what people must not miss: **do not stir the caramel**.
- *Italic* (`*italic*`) for asides: *the second batch is always better*.
- ~~Strikethrough~~ (`~~text~~`) for a change of heart: ~~1 tsp~~ 2 tsp cumin.
- `Inline code` (backticks) for exact numbers people will copy: `180 °C`, `75 % hydration`.

### A few HTML extras

The forum keeps a handful of HTML tags for the things Markdown has no shortcut for:

| You type | You get |
| :--- | :--- |
| `<mark>sumac</mark>` | <mark>sumac</mark> |
| `<kbd>Ctrl</kbd> + <kbd>Enter</kbd>` | <kbd>Ctrl</kbd> + <kbd>Enter</kbd> (sends your post) |
| `H<sub>2</sub>O` | H<sub>2</sub>O |
| `25 cm<sup>2</sup>` | 25 cm<sup>2</sup> |
| `<ins>added</ins>`, `<u>underlined</u>` | <ins>added</ins>, <u>underlined</u> |
| `<abbr title="tablespoon">tbsp</abbr>` | <abbr title="tablespoon">tbsp</abbr> |
| `<small>fine print</small>` | <small>fine print</small> |

In the editor, <kbd>Ctrl</kbd> + <kbd>B</kbd> and <kbd>Ctrl</kbd> + <kbd>I</kbd> wrap the selection in bold and italic.

## 4. Lists

Numbered lists are for steps, bullets for everything else. Indent by three spaces to nest:

1. Make the sauce
   - soften the onion slowly, at least 8 minutes
   - add the spices and let them sizzle for 30 seconds
     - cumin first: it burns the fastest
2. Crack in the eggs
3. Lid on, low heat, 6 minutes

#### Checklists

You can type `- [ ] preheat the oven`, but the forum shows it as a plain bullet: the tick boxes are removed along with every other form control. If you want ticks, use emoji instead:

- [x] ✅ chickpeas soaked overnight
- [ ] ⬜ oven preheated

## 5. Tables

Ingredient tables are the easiest thing to scan while cooking. A colon in the divider row sets each column's alignment: `:---` left, `:---:` centre, `---:` right.

| Ingredient | Amount | Note |
| :--- | :---: | ---: |
| Eggs | 4 | room temperature |
| Tinned tomatoes | 400 g | whole, crushed by hand |
| Cumin | 1 tsp | toasted |
| Feta | 80 g | optional |

## 6. Quotes and tips

> **Tip:** salt the onions as soon as they hit the pan. They release their water and soften instead of browning.
>
> > A quote inside a quote: handy when you answer someone who was quoting someone else.

When you press **Quote** under a post, the reply box starts with that post in `>` lines and your reply links back to it.

## 7. Links and mentions

- A link with a label: [Wikipedia on shakshouka](https://en.wikipedia.org/wiki/Shakshouka)
- A bare address in angle brackets becomes a link: <https://en.wikipedia.org/wiki/Maqluba>
- A link to another thread here: [the 3-day sourdough schedule](/t/baking/cook_sourdough)
- Mention someone with `@` and their username and they get a notification: @salma writes our Arabic recipes, @theo answers anything about bread, and @rania keeps the [weeknight dinner diary](/t/kitchen/cook_dinners) going.

Links open in a new tab.

## 8. Code blocks

Wrap anything that must keep its spacing (baker's percentages, a shopping list with aligned columns, a timer plan) in three backticks:

```
bread flour     450 g    90 %
whole wheat      50 g    10 %
water           375 g    75 %
salt             10 g     2 %
```

There is no colour highlighting, so a language name after the backticks is optional.

## 9. Hide the long bits

Put long side notes, spoilers and troubleshooting inside a collapsible block:

<details>
<summary>Why do recipes say "room-temperature eggs"?</summary>

Cold eggs straight from the fridge cool the sauce down and take longer to set, so the whites are still runny when the yolks are already hard. Ten minutes on the counter, or a minute in warm tap water, is enough.

**Markdown** works inside, as long as you leave an empty line after `</summary>` and before `</details>`.

</details>

## 10. Pictures

Add photos with the image button in the editor, or paste or drop them into the text. They are uploaded to the forum and show up for everyone, signed in or not:

![A spice flat-lay: paprika, turmeric, cumin, sumac, za'atar, pepper, salt and chilli]({{img:spice_flatlay}})

Small pictures stay small. To shrink a big one, give it a width with an HTML tag, like `<img src="…" alt="…" width="120">`:

<img src="{{img:fried_egg}}" alt="A fried egg, shown 120 pixels wide" width="120">

Pictures that live on other websites are never loaded here; they turn into a plain link, like this one: ![a photo on another site](https://example.com/photo.jpg)

## 11. Arabic and English together

Each post takes its direction from its first words: a post that starts in Arabic reads right to left, one that starts in English reads left to right. Arabic words inside an English sentence, like شكشوكة or مقلوبة, just work. For a whole Arabic paragraph inside an English post, wrap it in `<p dir="rtl">…</p>`:

<p dir="rtl">مرحبًا بكم في المطبخ! شاركونا وصفاتكم المجرّبة، واكتبوا المقادير بدقة، وأرفقوا صورة إن أمكن. وإذا كان عندكم سؤال، افتحوا موضوعًا من نوع «سؤال» حتى يتمكن صاحبه من اختيار أفضل إجابة.</p>

## 12. Line breaks and emoji

A single line break is kept,
so short lines like these
stay on their own lines.

Emoji are just text: 🍳 🥖 🧄 🌶️ 🍋 🫒. Shortcodes like `:smile:` are not converted, so paste the emoji itself.

---

#### What the forum does not do

- Footnotes (`[^1]`) stay plain text.
- Code blocks are not coloured.
- Embedded pages (iframes, such as video players), forms and scripts are removed.

Happy cooking, and welcome! بالهناء والشفاء 🌿
