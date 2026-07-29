export function enableFanFictionStorySelection(story: HTMLElement | null): void {
  if (!story) return;
  story.style.setProperty('user-select', 'text', 'important');
  story.style.setProperty('-webkit-user-select', 'text', 'important');
}
