import { Node, mergeAttributes } from "@tiptap/core";
import Suggestion from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";
import { ReactRenderer } from "@tiptap/react";
import { createElement } from "react";

import tippyLite from "./tippyLite";
import { SlashMenu, type SlashItem, type SlashMenuRef } from "../SlashMenu";
import { Ic } from "../../../../icons";

export interface WikiNoteChoice {
  id: string;
  title: string;
}

interface WikiLinkOptions {
  getNotes: () => WikiNoteChoice[];
}

const WIKI_SUGGESTION_KEY = new PluginKey("wikiLinkSuggestion");

export const WikiLink = Node.create<WikiLinkOptions>({
  name: "wikiLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return {
      getNotes: () => [],
    };
  },

  addAttributes() {
    return {
      noteId: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-note-id") ?? "",
        renderHTML: (attrs) => ({ "data-note-id": attrs.noteId }),
      },
      label: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-note-label") ?? el.textContent ?? "",
        renderHTML: (attrs) => ({ "data-note-label": attrs.label }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="wiki-link"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const label = (node.attrs.label as string) || "Note";
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": "wiki-link",
        class: "tyrolabs-wikilink",
      }),
      `[[${label}]]`,
    ];
  },

  renderText({ node }) {
    return `[[${(node.attrs.label as string) || "Note"}]]`;
  },

  addProseMirrorPlugins() {
    return [
      Suggestion<SlashItem>({
        pluginKey: WIKI_SUGGESTION_KEY,
        editor: this.editor,
        char: "[[",
        startOfLine: false,
        allowSpaces: true,
        items: ({ query }) => {
          const q = query.trim().toLowerCase();
          const notes = this.options.getNotes();
          return notes
            .filter((n) => !q || (n.title || "").toLowerCase().includes(q))
            .slice(0, 8)
            .map((n) => ({
              title: n.title || "Note sans titre",
              description: "Lien vers cette note",
              icon: createElement(Ic.Note, { width: 14, height: 14 }),
              shortcut: "[[ ]]",
              command: ({ editor, range }) => {
                editor
                  .chain()
                  .focus()
                  .deleteRange(range)
                  .insertContent([
                    {
                      type: "wikiLink",
                      attrs: { noteId: n.id, label: n.title || "Note" },
                    },
                    { type: "text", text: " " },
                  ])
                  .run();
              },
            }));
        },
        command: ({ editor, range, props }) => {
          props.command({ editor, range });
        },
        render: () => {
          let component: ReactRenderer<SlashMenuRef> | null = null;
          let popup: ReturnType<typeof tippyLite.create> | null = null;

          const renderProps = (
            items: SlashItem[],
            commandFn: (item: SlashItem) => void,
          ) => ({
            items,
            onSelect: commandFn,
          });

          return {
            onStart(props) {
              if (!props.items.length) return;
              const select = (item: SlashItem) =>
                props.command(item as unknown as Parameters<typeof props.command>[0]);
              component = new ReactRenderer(SlashMenu, {
                props: renderProps(props.items as SlashItem[], select),
                editor: props.editor,
              });
              popup = tippyLite.create({
                getReferenceClientRect: () =>
                  props.clientRect?.() ?? new DOMRect(0, 0, 0, 0),
                content: component.element as HTMLElement,
              });
            },
            onUpdate(props) {
              const select = (item: SlashItem) =>
                props.command(item as unknown as Parameters<typeof props.command>[0]);
              component?.updateProps(renderProps(props.items as SlashItem[], select));
              popup?.update({
                getReferenceClientRect: () =>
                  props.clientRect?.() ?? new DOMRect(0, 0, 0, 0),
              });
            },
            onKeyDown(props) {
              if (props.event.key === "Escape") {
                popup?.destroy();
                return true;
              }
              return component?.ref?.onKeyDown(props.event) ?? false;
            },
            onExit() {
              popup?.destroy();
              component?.destroy();
              popup = null;
              component = null;
            },
          };
        },
      }),
    ];
  },
});
