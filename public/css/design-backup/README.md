# Aviora Education — Pre-Reference Design Backup

This directory preserves the exact stylesheet configuration prior to applying `/css/theme-reference.css`.

## Original `<head>` Stylesheet Order in `public/index.html`

```html
  <!-- Stylesheets -->
  <link rel="stylesheet" href="/css/variables.css?v=3.1" />
  <link rel="stylesheet" href="/css/style.css?v=3.3" />
  <link rel="stylesheet" href="/css/components.css?v=4.2" />
  <link rel="stylesheet" href="/css/student.css?v=4.0" />
  <link rel="stylesheet" href="/css/teacher.css?v=2.12" />
  <link rel="stylesheet" href="/css/admin.css?v=3.3" />
  <link rel="stylesheet" href="/css/buddy.css?v=2.6" />
  <link rel="stylesheet" href="/css/design-system.css?v=2.4" />
```

All 8 original stylesheets above were left untouched. The reference design is isolated in `/css/theme-reference.css`.

## How `BACK DESIGN` Rollback Works

To restore the original visual design without affecting any backend logic, database records, user accounts, or functional updates:
1. Remove `<link rel="stylesheet" href="/css/theme-reference.css?v=1.0" />` from `public/index.html`.
2. Commit and push `public/index.html`.
