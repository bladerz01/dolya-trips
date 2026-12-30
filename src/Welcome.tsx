import { useState, type FormEvent } from 'react'
import { ArrowRight, CircleHelp, Eye, EyeOff, Play, UsersRound, ReceiptText, ArrowRightLeft } from 'lucide-react'
import type { Session } from '../shared.js'
import { Brand, ErrorText, Modal } from './ui.js'
import { api, message } from './lib.js'

export function Welcome({ onAuth, invite, cancelInvite }: {
  onAuth: (s: Session) => void; invite: boolean; cancelInvite: () => void
}) {
  const [register, setRegister] = useState(false)
  const [help, setHelp] = useState(false)
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  async function submit(e?: FormEvent<HTMLFormElement>) {
    e?.preventDefault()
    if (busy) return
    const path = !e ? 'demo' : register ? 'register' : 'login'
    setBusy(path)
    setError('')
    try {
      const data = e ? Object.fromEntries(new FormData(e.currentTarget)) : {}
      onAuth(await api<Session>('/' + path, data))
    } catch (err) { setError(message(err)); setBusy('') }
  }
  function toggle() {
    setRegister(!register); setError(''); setVisible(false)
  }
  return <div className="welcome">
    <header className="wrap row"><Brand/>
      <button className="text help" onClick={() => setHelp(true)}><CircleHelp/>Как это работает</button>
    </header>
    <main className="wrap welcome-body">
      <section className="intro">
        <h1>Общие расходы<br/><span>без путаницы</span></h1>
        <p>Записывайте, кто за что заплатил. Доля посчитает, сколько и кому нужно вернуть.</p>
        <img src="/travel.svg" width="560" height="324" alt=""/>
      </section>
      <section className="card auth">
        <h2>{register ? 'Регистрация' : 'Вход в аккаунт'}</h2>
        <p className="switch">{register ? 'Уже есть аккаунт?' : 'Впервые здесь?'}{' '}
          <button className="text" disabled={!!busy} onClick={toggle}>{register ? 'Войти' : 'Создать аккаунт'}</button>
        </p>
        {invite && <p className="notice">Вас пригласили в группу. Войдите или зарегистрируйтесь, чтобы присоединиться.</p>}
        <form className="stack" onSubmit={submit}>
          {register && <label>Имя<input name="name" autoComplete="name" required maxLength={40} placeholder="Как вас зовут?"/></label>}
          <label>Электронная почта<input type="email" name="email" required maxLength={254} autoComplete="email" placeholder="name@example.com"/></label>
          <div><label htmlFor="password">Пароль</label>
            <div className="input-icon">
              <input id="password" name="password" required minLength={8} maxLength={128} type={visible ? 'text' : 'password'}
                placeholder={register ? 'Не менее 8 символов' : 'Введите пароль'}
                autoComplete={register ? 'new-password' : 'current-password'}/>
              <button type="button" className="icon" aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
                onClick={() => setVisible(!visible)}>{visible ? <EyeOff/> : <Eye/>}</button>
            </div>
          </div>
          <ErrorText error={error}/>
          <button className="primary" disabled={!!busy}>{busy && busy !== 'demo' ? 'Подождите…' :
            register ? 'Зарегистрироваться' : 'Войти'}<ArrowRight/></button>
        </form>
        {invite ? <button className="text cancel" onClick={cancelInvite}>Отклонить приглашение</button> :
          <><div className="or">или</div>
            <button className="soft" disabled={!!busy} onClick={() => submit()}><Play size={17}/>
              {busy === 'demo' ? 'Готовим поездку…' : 'Попробовать демо'}
            </button>
            <small>Поездка в Минск · Без регистрации</small>
          </>}
      </section>
    </main>
    {help && <Modal title="Как работает Доля" close={() => setHelp(false)}>
      <div className="guide">
        <UsersRound/><div><h3>Соберите друзей</h3><p>Создайте группу для поездки или ужина. Отправьте друзьям ссылку на вступление.</p></div>
        <ReceiptText/><div><h3>Добавьте расходы</h3><p>Выберите плательщика. Поделите сумму поровну или укажите долю каждого.</p></div>
        <ArrowRightLeft/><div><h3>Рассчитайтесь</h3><p>Доля зачтёт взаимные долги и подскажет, кому и сколько вернуть. Передайте деньги сами и отметьте перевод в группе.</p></div>
      </div>
    </Modal>}
  </div>
}
