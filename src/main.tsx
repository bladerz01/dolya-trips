import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, ChevronDown, LogOut, Plus, UsersRound } from 'lucide-react'
import type { Detail, Group, Session, Transfer, User } from '../shared.js'
import { api, APIError, message, signedOut } from './lib.js'
import { Avatar, Brand, ErrorText, InviteLink, Modal } from './ui.js'
import { Dashboard } from './Dashboard.js'
import { ExpenseForm, PaymentForm } from './Operations.js'
import { Welcome } from './Welcome.js'
import '@fontsource-variable/onest'
import './style.css'

type Panel = 'groups' | 'create' | 'invite' | 'expense' | 'profile' | 'join' | Transfer
const readToken = () => new URLSearchParams(location.hash.slice(1)).get('join') ?? ''

function Workspace({ user, initial, token, clearToken, signOut }: {
  user: User; initial: Group[]; token: string; clearToken: () => void; signOut: () => void
}) {
  const [groups, setGroups] = useState(initial)
  const [current, setCurrent] = useState(() => initial.find(g => String(g.id) === localStorage.getItem('lastGroup'))?.id ?? initial[0]?.id)
  const [detail, setDetail] = useState<Detail>()
  const [panel, setPanel] = useState<Panel | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [links, setLinks] = useState<Record<number, string>>({})
  const revision = useRef(0)
  const link = links[current] ?? ''

  function open(next: Panel | null) { setPanel(next); setError('') }
  function close() {
    if (panel === 'join') clearToken()
    open(null)
  }
  useEffect(() => { if (token) open('join') }, [token])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 3000)
    return () => clearTimeout(t)
  }, [notice])
  const refresh = useCallback(async () => {
    if (!current) return
    const version = ++revision.current
    try {
      const data = await api<Detail>('/groups/' + current)
      if (version === revision.current) {
        setDetail(data)
        setLoadError('')
      }
    } catch (err) {
      if (version !== revision.current) return
      if (err instanceof APIError && err.status === 401) signOut()
      else setLoadError(message(err))
    }
  }, [current, signOut])
  useEffect(() => {
    refresh()
    return () => { revision.current++ }
  }, [refresh])
  useEffect(() => {
    if (panel) return
    const poll = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', poll)
    const timer = setInterval(poll, 30_000)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll) }
  }, [refresh, panel])

  async function run(task: () => Promise<void>) {
    if (busy) return
    setError('')
    setBusy(true)
    try { await task() }
    catch (err) {
      if (err instanceof APIError && err.status === 401) signOut()
      else setError(message(err))
    } finally { setBusy(false) }
  }
  function choose(group: Group) {
    setGroups(gs => gs.some(g => g.id === group.id) ? gs : [group, ...gs])
    localStorage.setItem('lastGroup', String(group.id))
    if (current !== group.id) {
      setDetail(undefined)
      setLoadError('')
      setCurrent(group.id)
    } else refresh()
    close()
    window.scrollTo(0, 0)
  }
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const name = String(new FormData(e.currentTarget).get('name')).trim()
    if (!name) return setError('Введите название группы.')
    run(async () => choose(await api<Group>('/groups', { name })))
  }
  function invite() {
    run(async () => {
      const data = await api<{ token: string }>('/groups/' + current + '/invite', {})
      setLinks(old => ({ ...old, [current]: location.origin + '/#join=' + data.token }))
    })
  }
  function save(path: string, body: object) {
    run(async () => {
      const updated = await api<Detail>('/groups/' + current + '/' + path, body)
      revision.current++
      setDetail(updated)
      setNotice(path === 'payments' ? 'Перевод учтён' : 'Расход добавлен')
      setLoadError('')
      close()
    })
  }
  const dialog = { close, busy }
  const form = detail && { detail, userId: user.id, busy, error, save }
  return <>
    <div className="top"><header className="wrap row">
      <div className="line"><Brand/>{user.demo && <span className="badge">Демо</span>}</div>
      <div className="line nav">
        <button className="text" onClick={() => open('groups')}><UsersRound/>Группы</button>
        <button className="profile" aria-label="Профиль" onClick={() => open('profile')}>
          <Avatar person={user} index={detail?.members.findIndex(m => m.id === user.id) ?? 0}/>
          <span>{user.name}</span><ChevronDown/>
        </button>
      </div>
    </header></div>
    {loadError && <div className="wrap"><ErrorText error={loadError}/><button className="text" onClick={refresh}>Повторить</button></div>}
    {detail ? <Dashboard key={current} detail={detail} current={user.id}
      switchGroup={() => open('groups')} invite={() => {
        open('invite')
        if (!link && !detail.inviteActive) invite()
      }} add={() => open('expense')} pay={open}/> :
      !groups.length ? <main className="welcome-group wrap">
        <img src="/travel.svg" width="330" alt=""/>
        <h1>Создайте первую группу</h1>
        <p>Пригласите друзей по ссылке и начните записывать общие расходы.</p>
        <button className="primary" onClick={() => open('create')}><Plus/>Создать группу</button>
      </main> : !loadError && <Loading/>}
    {panel === 'groups' && <Modal title="Мои группы" {...dialog}>
      <div className="stack">
        <div>{groups.map(g => <button className="pick row" key={g.id} onClick={() => choose(g)}>
          <span className="line"><UsersRound/>{g.name}</span>{g.id === current && <Check/>}
        </button>)}</div>
        <button className="primary" onClick={() => open('create')}><Plus/>Создать группу</button>
      </div>
    </Modal>}
    {panel === 'profile' && <Modal title="Профиль" {...dialog}>
      <div className="stack">
        <strong>{user.name}</strong>
        <p>{user.demo ? 'Это ваша копия демо. После выхода вернуться в неё нельзя. При следующем запуске демо вы получите новую поездку.' : user.email}</p>
        <ErrorText error={error}/>
        <button className="outline" disabled={busy} onClick={() => run(async () => {
          await api('/logout', {}); signOut()
        })}><LogOut/>Выйти</button>
      </div>
    </Modal>}
    {panel === 'create' && <Modal title="Новая группа" {...dialog}>
      <form className="stack" onSubmit={create}>
        <label>Название группы<input name="name" required maxLength={60} placeholder="Например, отпуск в Сочи"/></label>
        <ErrorText error={error}/>
        <button className="primary" disabled={busy}>Создать</button>
      </form>
    </Modal>}
    {panel === 'invite' && <Modal title="Пригласить друзей" {...dialog}>
      {link ? <InviteLink link={link} renew={invite} busy={busy}/> : busy ? <p>Создаём ссылку…</p> :
        <div className="stack">
          {detail?.inviteActive && <p>У этой группы уже есть приглашение. Если выпустить новую ссылку, прежняя перестанет работать.</p>}
          <button className="primary" onClick={invite}>Выпустить ссылку</button>
        </div>}
      <ErrorText error={error}/>
    </Modal>}
    {panel === 'join' && <Modal title="Приглашение в группу" {...dialog}>
      <div className="stack">
        <p>Вы войдёте как <strong>{user.name}</strong>. Участники группы увидят ваше имя и смогут включать вас в расходы.</p>
        {user.demo && <p className="notice">Сейчас вы в демо. Чтобы сохранить доступ, войдите в постоянный аккаунт.</p>}
        <ErrorText error={error}/>
        <button disabled={busy} className="primary" onClick={() => run(async () => choose(await api<Group>('/join', { token })))}>
          Вступить в группу
        </button>
        <button className="text" disabled={busy} onClick={() => run(async () => {
          await api('/logout', {}); signOut()
        })}>Сменить аккаунт</button>
      </div>
    </Modal>}
    {form && panel === 'expense' && <Modal title="Новый расход" {...dialog}><ExpenseForm {...form}/></Modal>}
    {form && panel && typeof panel === 'object' && <Modal title="Отметить перевод" {...dialog}>
      <PaymentForm {...form} transfer={panel}/>
    </Modal>}
    {notice && <div className="toast" role="status"><Check/>{notice}</div>}
  </>
}

function Loading() { return <div className="loading" role="status">Загрузка…</div> }

function App() {
  const [session, setSession] = useState<Session>()
  const [token, setToken] = useState(readToken)
  const [error, setError] = useState('')
  const signOut = useCallback(() => { setSession(signedOut); localStorage.removeItem('lastGroup') }, [])
  useEffect(() => {
    const onHash = () => setToken(readToken())
    window.addEventListener('hashchange', onHash)
    api<Session>('/session').then(setSession).catch(err => setError(message(err)))
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  function clearToken() { history.replaceState(null, '', '/'); setToken('') }
  if (error) return <main className="welcome-group"><ErrorText error={error}/>
    <button className="primary" onClick={() => location.reload()}>Повторить</button></main>
  if (!session) return <Loading/>
  if (!session.user) return <Welcome onAuth={setSession} invite={!!token} cancelInvite={clearToken}/>
  return <Workspace key={session.user.id} user={session.user} initial={session.groups} token={token}
    clearToken={clearToken} signOut={signOut}/>
}

createRoot(document.getElementById('root')!).render(<App/>)
