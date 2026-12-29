<template>
  <div class="release-notes">
    <div class="release-notes-title">
      <n-icon :component="DescriptionRound" />
      {{ $t("setting.releaseNotesTitle") }}
    </div>
    <!-- A box of its own: n-scrollbar takes no scoped style. -->
    <div class="release-notes-body">
      <n-scrollbar style="max-height: 320px">
        <div
          class="release-notes-markdown markdown-body"
          :data-theme="setting.getSiteTheme === 'dark' ? 'dark' : 'light'"
          v-html="html"
        />
      </n-scrollbar>
    </div>
  </div>
</template>

<script setup lang="ts">
import { DescriptionRound } from "@vicons/material";
import MarkdownIt from "markdown-it";
import { settingStore } from "@/store";

const props = defineProps<{ markdown: string }>();

const setting = settingStore();
const md = new MarkdownIt({ html: false, breaks: true, linkify: true });
const html = computed(() => md.render(props.markdown));
</script>

<style lang="scss" scoped>
.release-notes {
  display: flex;
  flex-direction: column;
  gap: 6px;

  .release-notes-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    opacity: 0.8;

    .n-icon {
      font-size: 14px;
    }
  }

  .release-notes-body {
    background: color-mix(in srgb, var(--text-primary) 4%, transparent);
    border-radius: var(--radius-sm);
    overflow: hidden;

    :deep(.release-notes-markdown) {
      --base-size-4: 0.25rem;
      --base-size-8: 0.5rem;
      --base-size-16: 1rem;
      --base-size-24: 1.5rem;
      --base-size-40: 2.5rem;
      --base-text-weight-medium: 500;
      --base-text-weight-normal: 400;
      --base-text-weight-semibold: 600;
      // The app's mono stack: it carries CJK faces, so Chinese in a release note's inline
      // code does not fall back to the browser's monospace default (a Song face on Windows).
      --fontStack-monospace: var(--font-family-mono);
      // Text, surfaces, borders and links are the app's (they follow the theme); only the
      // alert colours stay GitHub's, since a [!WARNING] means what it means there.
      --fontStack-sansSerif: var(--font-family-ui);
      --fgColor-accent: var(--main-color);
      --fgColor-attention: #9a6700;
      --fgColor-danger: #d1242f;
      --fgColor-default: var(--text-primary);
      --fgColor-done: #8250df;
      --fgColor-muted: var(--text-secondary);
      --fgColor-success: #1a7f37;
      --bgColor-attention-muted: #fff8c5;
      --bgColor-default: transparent;
      --bgColor-muted: color-mix(in srgb, var(--text-primary) 5%, transparent);
      --bgColor-neutral-muted: color-mix(in srgb, var(--text-primary) 10%, transparent);
      --borderColor-accent-emphasis: var(--main-color);
      --borderColor-attention-emphasis: #9a6700;
      --borderColor-danger-emphasis: #cf222e;
      --borderColor-default: var(--border-strong);
      --borderColor-done-emphasis: #8250df;
      --borderColor-muted: var(--border-color);
      --borderColor-neutral-muted: var(--borderColor-muted);
      --borderColor-success-emphasis: #1a7f37;
      --focus-outlineColor: var(--borderColor-accent-emphasis);

      box-sizing: border-box;
      min-width: 0;
      padding: 16px;
      margin: 0;
      color: var(--fgColor-default);
      font-family: var(--fontStack-sansSerif);
      font-size: 14px;
      font-weight: var(--base-text-weight-normal);
      line-height: 1.5;
      word-wrap: break-word;
      color-scheme: light;
      background-color: var(--bgColor-default);
      -webkit-text-size-adjust: 100%;

      &[data-theme="dark"] {
        --fgColor-attention: #d29922;
        --fgColor-danger: #f85149;
        --fgColor-done: #ab7df8;
        --fgColor-success: #3fb950;
        --bgColor-attention-muted: #bb800926;
        --borderColor-attention-emphasis: #9e6a03;
        --borderColor-danger-emphasis: #da3633;
        --borderColor-done-emphasis: #8957e5;
        --borderColor-success-emphasis: #238636;

        color-scheme: dark;
      }

      * {
        box-sizing: border-box;
      }

      &::before,
      &::after {
        display: table;
        content: "";
      }

      &::after {
        clear: both;
      }

      > *:first-child {
        margin-top: 0 !important;
      }

      > *:last-child {
        margin-bottom: 0 !important;
      }

      h1,
      h2,
      h3,
      h4,
      h5,
      h6 {
        margin-top: var(--base-size-24);
        margin-bottom: var(--base-size-16);
        font-weight: var(--base-text-weight-semibold);
        line-height: 1.25;
      }

      h1,
      h2 {
        padding-bottom: 0.3em;
        border-bottom: 1px solid var(--borderColor-muted);
      }

      h1 {
        margin: 0.67em 0;
        font-size: 2em;
      }

      h2 {
        font-size: 1.5em;
      }

      h3 {
        font-size: 1.25em;
      }

      h4 {
        font-size: 1em;
      }

      h5 {
        font-size: 0.875em;
      }

      h6 {
        color: var(--fgColor-muted);
        font-size: 0.85em;
      }

      p,
      blockquote,
      ul,
      ol,
      dl,
      table,
      pre,
      details {
        margin-top: 0;
        margin-bottom: var(--base-size-16);
      }

      p {
        margin-top: 0;
        margin-bottom: 10px;
      }

      a {
        color: var(--fgColor-accent);
        text-decoration: none;
        background-color: transparent;
      }

      @media (hover: hover) {
        a:hover {
          text-decoration: underline;
        }
      }

      strong {
        font-weight: var(--base-text-weight-semibold);
      }

      mark {
        color: var(--fgColor-default);
        background-color: var(--bgColor-attention-muted);
      }

      small {
        font-size: 90%;
      }

      sub,
      sup {
        position: relative;
        font-size: 75%;
        line-height: 0;
        vertical-align: baseline;
      }

      sub {
        bottom: -0.25em;
      }

      sup {
        top: -0.5em;
      }

      ul,
      ol {
        margin-top: 0;
        margin-bottom: 0;
        padding-left: 2em;
      }

      ol ol,
      ul ol {
        list-style-type: lower-roman;
      }

      ul ul ol,
      ul ol ol,
      ol ul ol,
      ol ol ol {
        list-style-type: lower-alpha;
      }

      ul ul,
      ul ol,
      ol ol,
      ol ul {
        margin-top: 0;
        margin-bottom: 0;
      }

      li + li {
        margin-top: 0.25em;
      }

      li > p {
        margin-top: var(--base-size-16);
      }

      blockquote {
        margin: 0;
        padding: 0 1em;
        color: var(--fgColor-muted);
        border-left: 0.25em solid var(--borderColor-default);
      }

      blockquote > :first-child {
        margin-top: 0;
      }

      blockquote > :last-child {
        margin-bottom: 0;
      }

      hr {
        box-sizing: content-box;
        height: 0.25em;
        padding: 0;
        margin: var(--base-size-24) 0;
        overflow: hidden;
        background-color: var(--borderColor-default);
        border: 0;
      }

      kbd {
        display: inline-block;
        padding: var(--base-size-4);
        color: var(--fgColor-default);
        font: 11px
          var(
            --fontStack-monospace,
            ui-monospace,
            SFMono-Regular,
            "SF Mono",
            Menlo,
            Consolas,
            "Liberation Mono",
            monospace
          );
        line-height: 10px;
        vertical-align: middle;
        background-color: var(--bgColor-muted);
        border: solid 1px var(--borderColor-neutral-muted);
        border-radius: var(--radius-sm);
        box-shadow: inset 0 -1px 0 var(--borderColor-neutral-muted);
      }

      code,
      tt,
      samp {
        padding: 0.2em 0.4em;
        margin: 0;
        font-family: var(--fontStack-monospace);
        font-size: 85%;
        white-space: break-spaces;
        background-color: var(--bgColor-neutral-muted);
        border-radius: var(--radius-sm);
      }

      pre,
      code,
      kbd,
      samp,
      tt {
        font-family: var(--fontStack-monospace);
      }

      pre {
        padding: var(--base-size-16);
        margin-top: 0;
        margin-bottom: 0;
        overflow: auto;
        color: var(--fgColor-default);
        font-size: 85%;
        line-height: 1.45;
        word-wrap: normal;
        background-color: var(--bgColor-muted);
        border-radius: var(--radius-sm);
      }

      pre code {
        display: inline;
        max-width: none;
        padding: 0;
        margin: 0;
        overflow: visible;
        font-size: 100%;
        line-height: inherit;
        white-space: pre;
        word-break: normal;
        background: transparent;
        background-color: transparent;
        border: 0;
      }

      table {
        display: block;
        width: max-content;
        max-width: 100%;
        overflow: auto;
        border-spacing: 0;
        border-collapse: collapse;
      }

      tr {
        background-color: var(--bgColor-default);
        border-top: 1px solid var(--borderColor-muted);
      }

      tr:nth-child(2n) {
        background-color: var(--bgColor-muted);
      }

      th,
      td {
        padding: 6px 13px;
        border: 1px solid var(--borderColor-default);
      }

      th {
        font-weight: var(--base-text-weight-semibold);
      }

      img {
        max-width: 100%;
        box-sizing: content-box;
        border-style: none;
      }

      img[align="right"] {
        padding-left: 20px;
      }

      img[align="left"] {
        padding-right: 20px;
      }
    }
  }
}
</style>
