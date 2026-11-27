# Render comparison (§9.6 acceptance)

Each sheet shows: **Canva PNG | our render | 50% blend | difference ×4**.

Each layout is rendered with the Canva sample photo, through the same template stored in Supabase. Regenerate with:

```powershell
npx tsx scripts/compare-render.ts --client atp --layout A
```

| Layout | Best alignment shift | Mean abs diff (0–255) | Pixels differing > 48 |
|---|---|---|---|
| A | 0 px, 0 px | 8.3 | 3.0 % |
| B | 0 px, −1 px | 8.2 | 3.3 % |

The difference images show only anti-aliasing along edges. Canva's PNG was exported at 1620 px and downscaled for the comparison; ours is drawn natively at 1080 px.
