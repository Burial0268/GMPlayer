<!-- One row of a settings card, laid out as Miuix does it: a name over its description, the control
     at the end, no line between rows. `#below` is for what needs the whole width. -->
<template>
  <div :class="['settings-row', { disabled }]">
    <div v-if="label" class="line">
      <div class="text">
        <div class="name">{{ label }}<slot name="badge" /></div>
        <div v-if="tip || $slots.tip" class="tip">
          <slot name="tip">{{ tip }}</slot>
        </div>
      </div>
      <div class="control"><slot /></div>
    </div>
    <div v-if="$slots.below" class="below"><slot name="below" /></div>
  </div>
</template>

<script setup lang="ts">
defineProps<{ label?: string; tip?: string; disabled?: boolean }>();
</script>

<style lang="scss" scoped>
.line {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  min-height: 56px;
  padding: 12px 16px;
  box-sizing: border-box;
}

.text {
  // Once less than this is left for it, the control goes on a line of its own.
  flex: 1 1 140px;
  min-width: 0;

  .disabled & {
    opacity: 0.5;
  }
}

.name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: var(--font-size-body);
  font-weight: 500;
  line-height: var(--line-height-body);
}

.tip {
  margin-top: 1px;
  font-size: var(--font-size-footnote);
  line-height: var(--line-height-body);
  color: var(--text-secondary);
}

.control {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  max-width: 100%;
  margin-left: auto;
  font-size: var(--font-size-footnote);
  color: var(--text-secondary);

  // A control with this class answers to the whole line.
  :deep(.row-hit)::after {
    content: "";
    position: absolute;
    inset: 0;
    cursor: pointer;
    transition: background-color var(--duration-100) linear;
  }

  @media (hover: hover) {
    :deep(.row-hit):hover::after {
      background-color: var(--hover-overlay);
    }
  }

  :deep(.row-hit):active::after {
    background-color: var(--active-overlay);
  }
}

.below {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 2px 16px 16px;

  &:first-child {
    padding-top: 16px;
  }
}
</style>
