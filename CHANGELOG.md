# Changelog

Each release's section is what users see in the GitHub Release and in the in-app update notice.
A pull request that changes the app adds a `## X.Y.Z` section here and bumps the version
(`sh .github/version.sh set X.Y.Z`); merging it tags and publishes the release. Versions before 0.11.0
are described on the [Releases page](https://github.com/rotkiv93/studyllm/releases).

## 0.14.0

- A cleaner window: the separate title strips are gone. The Chat / Course switch now sits at the top of
  the left bar.
- New tools button next to the message box: switch Deep Research, your documents and each connected tool
  on or off for the chat, and start stopped ones, without opening Settings.
- "Tools & Connections" and "Accounts (Plugins)" are now one **Connections** panel, redesigned: a search
  box on every tab, tools shown as cards with a plain description, and filters by kind (research, files,
  helpers) when looking for new ones.
- Six new tools to discover: PubMed, MarkItDown, Sequential Thinking, Calculator, Context7 and Tavily
  search.

## 0.13.2

- Security update to the library that connects the app to tool servers: a malicious remote server can no
  longer make the app run out of memory.

## 0.13.1

- Security updates to the libraries the app is built with.
- macOS: saved keys and account tokens now share one keychain entry, so after an update the system
  asks for permission far fewer times. The first launch of this version still asks once per old entry.

## 0.13.0

- Ollama can now be on your computer or on a server. In **Providers**, pick **Ollama (local or remote)**,
  type the server address and, if the server asks for one, an API key. OpenAI-compatible proxies in front
  of Ollama, such as LiteLLM, work too. **Test connection** (under **Edit**) checks that the chosen
  model really answers.
- When a provider can't answer, the chat now shows what it said instead of claiming a rate limit, and a
  refused request no longer blocks that provider for 30 seconds.
- A reply with no text (for example a "thinking" model with a very short maximum length) now says so
  instead of leaving an empty answer in the chat.

## 0.12.0

- Math in answers now renders properly (KaTeX): `$E = mc^2$`, `$$\sum_i x_i$$`, `\(...\)` and `\[...\]`
  show as formulas, offline, in light and dark. Prices like "$5 and $10" stay plain text. Copy and
  export still give the original LaTeX.

## 0.11.1

- The chat search box now sits on the same row as **New chat** in the sidebar, saving vertical space.
- On large and ultrawide screens (≥1920px) the chat column and wide panels grow with the window
  instead of staying a narrow strip.

## 0.11.0

- Search across all your chats: type in the box above the conversation list, click a result and the chat
  opens scrolled to that message.
- The app can now update itself: Settings → App updates checks GitHub, verifies the download's signature
  and restarts into the new version.
