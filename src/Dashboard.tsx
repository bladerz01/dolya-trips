import { useState } from 'react'
import { ArrowRight, CheckCheck, ChevronDown, ChevronRight, Plus, UserPlus, UsersRound, Wallet } from 'lucide-react'
import type { Detail, Expense, Payment, Transfer } from '../shared.js'
import { money, people, plural } from './lib.js'
import { Avatar, CategoryIcon } from './ui.js'

function Overview({ detail }: { detail: Detail }) {
  const { ledger, expenses } = detail
  let arc = 0
  return <section className="card overview">
    <div className="total">
      <div className="line"><Wallet/>Всего потратили</div>
      <strong className="total-amount">{money(ledger.total)}</strong>
      <span>{plural(expenses.length, 'расход', 'расхода', 'расходов')}</span>
    </div>
    {ledger.total ? <div className="chart">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="42" stroke="#eef1f7"/>
        {ledger.categories.map(({ category, amount }) => {
          const part = amount / ledger.total * 100
          const offset = arc
          arc += part
          return <circle key={category} cx="50" cy="50" r="42" data-category={category} pathLength="100"
            strokeDasharray={part + ' ' + (100 - part)} strokeDashoffset={-offset}/>
        })}
      </svg>
      <div className="legend">{ledger.categories.map(c => <div key={c.category} className="row">
        <span className="line"><i data-category={c.category}/>{c.category}</span><strong className="num">{money(c.amount)}</strong>
      </div>)}</div>
    </div> : <p className="empty">Здесь появятся суммы по категориям.</p>}
  </section>
}

function Balances({ detail, current }: { detail: Detail; current: number }) {
  const { members, ledger } = detail
  const name = people(members, current)
  return <section className="card balances">
    <h2>Балансы</h2>
    <p className="hint">Плюс — получит, минус — вернёт</p>
    {ledger.balances.map(({ userId, paid, share, sent, received, net }, i) =>
      <details key={userId}>
        <summary className="row">
          <span className="line"><Avatar person={members[i]} index={i}/>{name(userId)}</span>
          <span className="line"><strong className={'num ' + (net > 0 ? 'positive' : net < 0 ? 'negative' : '')}>{money(net, true)}</strong>
            <ChevronDown/></span>
        </summary>
        <div className="breakdown">
          <div className="row">Оплачено<strong>{money(paid)}</strong></div>
          <div className="row">Своя доля<strong>{money(-share)}</strong></div>
          <div className="row">Отправлено<strong>{money(sent, true)}</strong></div>
          <div className="row">Получено<strong>{money(-received)}</strong></div>
          <div className="row">Баланс<strong>{money(net, true)}</strong></div>
        </div>
      </details>)}
  </section>
}

function Transfers({ detail, current, pay }: { detail: Detail; current: number; pay: (t: Transfer) => void }) {
  const name = people(detail.members, current)
  const { transfers } = detail.ledger
  return <section className="card transfers">
    <h2>Кто кому переводит</h2>
    {transfers.length ? transfers.map(t =>
      <div className="transfer" key={t.fromId + '-' + t.toId}>
        <div className="row">
          <div className="route"><strong>{name(t.fromId)}</strong><ArrowRight/><strong>{name(t.toId, false)}</strong></div>
          <strong className="num">{money(t.amount)}</strong>
        </div>
        {t.fromId === current && <button className="soft" onClick={() => pay(t)}><CheckCheck/>Отметить перевод</button>}
      </div>) : <p className="line done"><CheckCheck/>{detail.payments.length ? 'Все рассчитались' : 'Долгов нет'}</p>}
  </section>
}

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })

function History({ detail, current }: { detail: Detail; current: number }) {
  const [limit, setLimit] = useState(12)
  const [filter, setFilter] = useState('Все')
  const name = people(detail.members, current)
  const entries: (Expense | Payment)[] = [...detail.expenses, ...detail.payments]
    .sort((a, b) => b.id - a.id)
    .filter(item => filter === 'Все' || ('title' in item ? filter === 'Расходы' : filter === 'Переводы'))
  return <section className="card history">
    <div className="row"><h2>История операций</h2>
      <select aria-label="Тип операции" value={filter} onChange={e => { setFilter(e.target.value); setLimit(12) }}>
        <option>Все</option><option>Расходы</option><option>Переводы</option>
      </select>
    </div>
    {!entries.length && <p className="empty">{filter === 'Все' ? 'Добавьте первый расход, чтобы начать расчёт.' : 'Таких операций пока нет.'}</p>}
    {entries.slice(0, limit).map(entry => {
      const expense = 'title' in entry
      return <details key={entry.id}>
        <summary className="row">
          <span className="line">
            <CategoryIcon category={expense ? entry.category : 'Перевод'}/>
            <span>{expense ? entry.title : 'Возврат долга'}
              <small>{expense ? name(entry.payerId) : name(entry.fromId) + ' → ' + name(entry.toId)}
                {' · '}{dateFormat.format(new Date(entry.createdAt))}</small>
            </span>
          </span>
          <span className="line"><strong className="num">{money(entry.amount)}</strong><ChevronDown/></span>
        </summary>
        <div className="breakdown">{expense ? <>
          <div className="row">Категория<strong>{entry.category}</strong></div>
          <div className="row">Плательщик<strong>{name(entry.payerId)}</strong></div>
          <div className="row">Способ деления<strong>{entry.mode === 'equal' ? 'Поровну' : 'Вручную'}</strong></div>
          {entry.shares.map(s => <div className="row" key={s.userId}><span>{name(s.userId)}</span><strong>{money(s.amount)}</strong></div>)}
          <small>Запись добавил(а) {name(entry.createdBy)}</small>
        </> : <>
          <div className="row">Отправитель<strong>{name(entry.fromId)}</strong></div>
          <div className="row">Получатель<strong>{name(entry.toId)}</strong></div>
          <small>Возврат учтён в балансе и не увеличивает расходы.</small>
        </>}</div>
      </details>
    })}
    {entries.length > limit && <button className="text" onClick={() => setLimit(n => n + 12)}>Показать ещё<ChevronRight/></button>}
  </section>
}

export function Dashboard({ detail, current, invite, add, pay, switchGroup }: {
  detail: Detail; current: number; invite: () => void; add: () => void; pay: (t: Transfer) => void; switchGroup: () => void
}) {
  return <main className="wrap dashboard">
    <div className="row title-bar">
      <div className="group-name">
        <button className="group-switch" onClick={switchGroup} aria-label="Мои группы"><h1>{detail.group.name}</h1><ChevronDown/></button>
        <span className="line"><UsersRound/>{plural(detail.members.length, 'участник', 'участника', 'участников')}</span>
      </div>
      <div className="actions">
        {current === detail.group.ownerId && <button className="outline" onClick={invite}><UserPlus/>Пригласить</button>}
        <button className="primary" onClick={add}><Plus/>Добавить расход</button>
      </div>
    </div>
    <div className="grid">
      <Overview detail={detail}/>
      <Transfers detail={detail} current={current} pay={pay}/>
      <Balances detail={detail} current={current}/>
      <History detail={detail} current={current}/>
    </div>
  </main>
}
