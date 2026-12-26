/** One object for every row: a new one per render would make each `n-card` render again. */
export const ROW_CONTENT_STYLE = {
  padding: "16px",
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
} as const;
