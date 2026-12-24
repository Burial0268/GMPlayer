<template>
  <div class="date-badge" data-navigation-decoration="cover-top-left" aria-hidden="true">
    <span class="date-day" data-navigation-decoration="cover-top-left">{{ day.getDate() }}</span>
    <span class="date-copy">
      <span data-navigation-decoration="cover-top-left">{{ month }}</span>
      <span data-navigation-decoration="cover-top-left">{{
        $t("home.modules.dailySongs.label")
      }}</span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

/** `date` is a day of recommendations, `YYYY-MM-DD`. */
const props = defineProps<{ date: string }>();
const { locale } = useI18n();
// With a time it is read as local, not UTC.
const day = computed(() => new Date(`${props.date}T00:00`));
const month = computed(() =>
  new Intl.DateTimeFormat(locale.value, { month: "short" }).format(day.value).toUpperCase(),
);
</script>

<style lang="scss" scoped>
.date-badge {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100% - 24px);
  padding: 7px 10px;
  color: rgba(255, 255, 255, 0.94);
  background: rgba(14, 14, 15, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-pill);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
}

.date-day {
  font-size: 22px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.05em;
}

.date-copy {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.68);
  font-size: 9px;
  font-weight: 700;
  line-height: normal;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  white-space: nowrap;
}

// Home's card, narrowed.
@container daily-card (max-width: 340px) {
  .date-badge {
    top: 8px;
    left: 8px;
    padding: 7px 9px;
  }
}

@container daily-card (max-width: 280px) {
  .date-copy span:last-child {
    display: none;
  }
}
</style>
