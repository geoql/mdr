<script setup lang="ts">
  import { memoryRoutes } from '~/data/landing';

  defineProps<{
    kicker: string;
    title: string;
    sub: string;
  }>();
</script>

<template>
  <section id="browser" class="border-t border-border-soft py-24 lg:py-32">
    <div class="mx-auto max-w-330 px-5 lg:px-8">
      <div class="max-w-[58ch] mb-14">
        <span
          class="font-mono text-[11.5px] tracking-[0.14em] uppercase text-ink-muted"
          >{{ kicker }}</span
        >
        <h2
          class="font-display font-400 text-ink leading-[1.05] tracking-tight mt-3 mb-4 text-[clamp(36px,4.8vw,56px)]"
        >
          {{ title }}
        </h2>
        <p
          class="text-ink-muted text-[clamp(15.5px,1.3vw,18px)] leading-[1.6] max-w-[60ch]"
        >
          {{ sub }}
        </p>
      </div>

      <div class="rounded-lg border border-border bg-surface overflow-hidden">
        <div
          class="relative grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] items-center gap-6 lg:gap-10 px-6 py-10 lg:px-10 lg:py-14 border-b border-border"
        >
          <div
            aria-hidden="true"
            class="absolute inset-0 dot-grid opacity-40 pointer-events-none"
          />
          <div class="relative lg:text-right">
            <div class="text-ink font-semibold text-xl/tight">
              OpenCode, Claude Code
            </div>
            <div class="text-ink-muted text-[14.5px] mt-1">
              write down what they learn
            </div>
          </div>
          <div
            class="relative font-display italic text-accent leading-none text-[clamp(32px,4.6vw,60px)]"
          >
            ~/.config/macrodata
          </div>
          <div class="relative">
            <div class="text-ink font-semibold text-xl/tight">
              Aside browser
            </div>
            <div class="text-ink-muted text-[14.5px] mt-1">
              looks it up while you browse
            </div>
          </div>
        </div>

        <div
          class="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border"
        >
          <div
            v-for="route in memoryRoutes"
            :key="route.key"
            class="p-6 lg:p-10 min-w-0"
          >
            <h3 class="font-semibold text-ink text-xl/tight m-0">
              {{ route.title }}
            </h3>
            <p class="text-ink-muted text-[14.5px] leading-[1.6] mt-3 mb-5">
              {{ route.body }}
            </p>
            <div
              class="flex items-center bg-bg border border-border rounded-md py-1.5 pl-3.5 pr-1.5 focus-within:border-ink-muted"
            >
              <code
                class="font-mono text-[13.5px] text-ink flex-1 min-w-0 truncate"
                >{{ route.value }}</code
              >
              <CopyButton
                :text="route.value"
                label="Copy"
                success-label="Copied"
              />
            </div>
            <p class="text-ink-muted text-[13px] leading-[1.6] mt-3 mb-0">
              {{ route.where }}
            </p>
          </div>
        </div>
      </div>

      <p class="text-ink-muted text-[14px] leading-[1.6] max-w-[72ch] mt-6">
        The files stay on your computer. When an agent or Aside uses a note,
        that text goes to the AI model it runs on, so keep passwords and keys
        out of memory.
      </p>
    </div>
  </section>
</template>
