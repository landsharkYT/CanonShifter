# Preserve concurrent checkpoints as sibling versions

Although normal generation controls enforce one writer, storage will preserve two unexpected concurrent accepted checkpoints for the same chapter as distinct sibling versions rather than reject or overwrite either result. IndexedDB transaction order assigns unique chapter-local version numbers and the last committed checkpoint becomes the reading selection; an aborted transaction changes nothing and consumes no number, preserving accepted work while keeping checkpoint creation atomic.
