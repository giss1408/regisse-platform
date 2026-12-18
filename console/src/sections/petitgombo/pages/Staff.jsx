import { useCallback, useEffect, useState } from 'react'
import { ErrorBox, Field } from '../../../ui.jsx'
import { useAction } from '../../../useAction.js'
import { api } from '../api.js'
import PageControls from '../PageControls.jsx'

const BASE = '/api/v1/admin/petitgombo'
const GROUPS = [
  ['enrolment_agent', 'Enrôlements'],
  ['verification_agent', 'Vérifications'],
  ['offer_moderator', 'Modération des offres'],
  ['catalogue_manager', 'Gestion du catalogue'],
]

const emptyStaff = { username: '', password: '', groups: [] }

export default function Staff() {
  const [accountPage, setAccountPage] = useState(1)
  const [devicePage, setDevicePage] = useState(1)
  const [accountsData, setAccountsData] = useState(null)
  const [devicesData, setDevicesData] = useState(null)
  const accounts = accountsData?.results || []
  const devices = devicesData?.results || []
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState(emptyStaff)
  const [active, setActive] = useState(true)
  const { busy: loadBusy, error: loadError, run: runLoad } = useAction()
  const action = useAction()

  const reload = useCallback(() => runLoad(async () => {
    const [staffResult, deviceResult] = await Promise.all([
      api(`${BASE}/staff?page=${accountPage}`),
      api(`${BASE}/staff-devices?page=${devicePage}`),
    ])
    setAccountsData(staffResult)
    setDevicesData(deviceResult)
  }), [runLoad, accountPage, devicePage])

  useEffect(() => { reload() }, [reload])

  const toggleGroup = (group) => {
    const groups = form.groups.includes(group)
      ? form.groups.filter((item) => item !== group)
      : [...form.groups, group]
    setForm({ ...form, groups })
  }

  const save = (event) => {
    event.preventDefault()
    action.run(async () => {
      if (selected) {
        await api(`${BASE}/staff/${selected.id}`, {
          method: 'PATCH',
          body: { is_active: active, groups: form.groups, ...(form.password ? { password: form.password } : {}) },
        })
      } else {
        await api(`${BASE}/staff`, { method: 'POST', body: form })
      }
      setSelected(null)
      setForm(emptyStaff)
      setActive(true)
      await reload()
    })
  }

  const edit = (account) => {
    setSelected(account)
    setActive(account.is_active)
    setForm({ username: account.username, password: '', groups: account.groups })
  }

  const deviceAction = (device, actionName) => action.run(async () => {
    await api(`${BASE}/staff-devices/${device.id}/${actionName}`, { method: 'POST' })
    await reload()
  })

  return (
    <section>
      <h1>Personnel et appareils</h1>
      <div className="staff-grid">
        <div>
          <h2>Personnel de l’application mobile</h2>
          {accounts.length ? (
            <table>
              <thead><tr><th>Identifiant</th><th>État</th><th>Groupes</th><th /></tr></thead>
              <tbody>{accounts.map((account) => (
                <tr key={account.id}>
                  <td>{account.username}</td><td>{account.is_active ? 'Actif' : 'Désactivé'}</td>
                  <td>{account.groups.map((group) => GROUPS.find(([id]) => id === group)?.[1] || group).join(', ') || 'Aucun'}</td>
                  <td><button className="ghost" onClick={() => edit(account)}>Modifier</button></td>
                </tr>
              ))}</tbody>
            </table>
          ) : !loadBusy && <p className="muted">Aucun compte local du personnel.</p>}
          <PageControls data={accountsData} page={accountPage} onChange={setAccountPage} />
          <form className="card" onSubmit={save}>
            <h2>{selected ? `Modifier ${selected.username}` : 'Créer un compte local'}</h2>
            {!selected ? (
              <>
                <Field label="Identifiant"><input required minLength={1} maxLength={150} value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} autoComplete="off" /></Field>
                <Field label="Mot de passe" hint="Au moins 8 caractères."><input type="password" required minLength={8} maxLength={200} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} autoComplete="new-password" /></Field>
              </>
            ) : (
              <>
                <p>Identifiant : <strong>{selected.username}</strong></p>
                <label className="check"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Compte actif</label>
                <Field label="Nouveau mot de passe" hint="Laisser vide pour ne pas le modifier."><input type="password" minLength={8} maxLength={200} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} autoComplete="new-password" /></Field>
              </>
            )}
            <fieldset className="group-checks">
              <legend>Droits du personnel local</legend>
              {GROUPS.map(([id, label]) => (
                <label className="check" key={id}><input type="checkbox" checked={form.groups.includes(id)} onChange={() => toggleGroup(id)} /> {label}</label>
              ))}
            </fieldset>
            <div className="row left"><button disabled={action.busy}>{selected ? 'Enregistrer' : 'Créer'}</button>{selected && <button type="button" className="ghost" onClick={() => { setSelected(null); setForm(emptyStaff); setActive(true) }}>Annuler</button>}</div>
          </form>
        </div>
        <div>
          <h2>Appareils du personnel</h2>
          {devices.length ? (
            <table>
              <thead><tr><th>Personnel</th><th>Appareil</th><th>État</th><th /></tr></thead>
              <tbody>{devices.map((device) => (
                <tr key={device.id}>
                  <td>{device.username}</td><td>{device.device_model} · {device.platform}</td><td>{device.status}</td>
                  <td>
                    {device.status === 'pending' && <button disabled={action.busy} onClick={() => deviceAction(device, 'activate')}>Activer</button>}
                    {device.status === 'active' && <button className="danger" disabled={action.busy} onClick={() => deviceAction(device, 'revoke')}>Révoquer</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          ) : !loadBusy && <p className="muted">Aucun appareil enregistré.</p>}
          <PageControls data={devicesData} page={devicePage} onChange={setDevicePage} />
        </div>
      </div>
      <ErrorBox error={loadError || action.error} />
    </section>
  )
}
