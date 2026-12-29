<!-- A line of text. It is a draft until the field is left or Enter: a download setting is written to
     disk each time. -->
<template>
  <n-input v-model:value="draft" :placeholder="placeholder" @blur="commit" @keyup.enter="commit" />
</template>

<script setup lang="ts">
const props = defineProps<{ value: string; placeholder?: string }>();
const emit = defineEmits<{ "update:value": [value: string] }>();

const draft = ref(props.value);
watch(
  () => props.value,
  (value) => (draft.value = value),
);

function commit() {
  const next = draft.value.trim();
  if (next !== props.value) emit("update:value", next);
}
</script>
