# Migrate V1 retained data into backup schema V2

CanonShifter will export backup schema V2 for transformation enablement and optional receipts while continuing to import V1 backups and local state by defaulting transformations to enabled with no receipt. Rejecting all earlier data would discard useful reader transformations, while accepting unknown future versions could misinterpret security- or retention-relevant fields, so restore remains strict and all-or-nothing outside this one explicit migration.
