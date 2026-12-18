export default function PageControls({ data, page, onChange }) {
  if (!data || (!data.previous && !data.next)) return null

  return (
    <nav className="row left" aria-label="Pagination des résultats">
      <button className="ghost" disabled={!data.previous} onClick={() => onChange(page - 1)}>
        Précédent
      </button>
      <span className="muted">Page {page} · {data.count} résultats</span>
      <button className="ghost" disabled={!data.next} onClick={() => onChange(page + 1)}>
        Suivant
      </button>
    </nav>
  )
}
