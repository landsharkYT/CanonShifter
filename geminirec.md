Yes, this project is highly feasible, but it requires bridging traditional DOM manipulation with complex LLM context management. The core functionality—extracting text, sending it to an AI, and injecting the result—is completely doable within a modern Firefox extension.

Here is a breakdown of how the different pieces fit together and the hurdles you will face.

---

> **Key insight:** The Background Script is the central hub. Content scripts cannot make secure external API calls or easily persist data, so all LLM prompting and memory management must be routed through the background script.

---

## 1. Visual Replacement & DOM Manipulation (Highly Feasible)

Firefox extensions use **Content Scripts** to read and modify the web page you are currently viewing.

* **Targeting:** You can write site-specific adapters that target the exact CSS selectors for the story text (e.g., `#workskin` for AO3, `#storytext` for FanFiction.net).
* **Injection:** Once the LLM returns the modified text, the content script swaps out the `innerHTML` or `textContent` of those containers.
* **UX Note:** Generating a 10,000-word chapter takes time. To make it feel responsive, you should use a `ReadableStream` to stream the LLM's response chunk-by-chunk directly into the DOM, mimicking a live "typing" effect rather than making the user wait 60 seconds for a sudden block of text.

## 2. LLM Integration & Prompting (Feasible)

You will need to pass the scraped text to an external LLM API (like OpenAI, Anthropic, or OpenRouter).

* **Bring Your Own Key (BYOK):** Because API calls cost money, you cannot bundle a free key into the extension. You must build an options page where users input their own API keys.
* **The Censorship Hurdle:** If users want to rewrite explicit content on sites like Literotica, mainstream APIs (like ChatGPT or Claude) will often refuse the prompt due to built-in safety filters—even if the prompt asks to *censor* the content. You will need to support platforms like OpenRouter that offer uncensored open-source models, or allow users to connect to a local API (like Ollama).

## 3. Multi-Chapter Coherence (The Hardest Challenge)

Modifying a single chapter is straightforward. Making the AI "remember" its changes across a 150,000-word fanfiction is the hardest part of this project.

* **The Problem:** You cannot feed the entire previous story into the LLM's context window for every new chapter—it is too expensive and will hit token limits.
* **The Solution:** Use `IndexedDB` (via a library like `localforage`) in your Background Script to store a "Story Bible." After the LLM edits Chapter 1, have it generate a short summary of the changes and character states. When the user loads Chapter 2, send the chapter text *plus* the running summary to the LLM to maintain coherence.

## 4. Exporting to EPUB/PDF/Markdown (Highly Feasible)

Once the modified text is cached in the extension's local storage, packaging it into a downloadable file is a standard procedure.

* **EPUB:** You can bundle a library like `jszip` to construct standard EPUB XML structures directly in the browser (similar to how extensions like WebToEpub operate).
* **Markdown:** Run the modified HTML through a library like `Turndown.js`.
* **PDF:** Use `html2pdf.js` to render the DOM elements into a PDF blob.

## Recommended Tech Stack

* **Framework:** React or Vue with Vite (using a plugin like `vite-plugin-web-extension` to handle the Manifest V3 builds).
* **Background Worker:** To handle the API calls, token management, and streaming logic securely.
* **Content Script:** Dedicated solely to parsing the DOM and rendering the streaming text.
* **Storage:** `IndexedDB` for saving the rewritten chapters and maintaining the cross-chapter memory state.