import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRightLeft, BedDouble, CarFront, Check, CircleEllipsis, Copy, ShoppingBag, Ticket, Utensils, X } from 'lucide-react'
import type { Category, Member } from '../shared.js'

export function Brand() {
  return <div className="brand"><img alt="" src="/mark.svg" width="40" height="40"/>Доля</div>
}

export function Avatar({ person, index }: { person: Member; index: number }) {
  return <span aria-hidden="true" className={'avatar tint' + index % 6}>{Array.from(person.name)[0]?.toUpperCase()}</span>
}

const icons = { 'Еда': Utensils, 'Транспорт': CarFront, 'Развлечения': Ticket, 'Жильё': BedDouble,
  'Покупки': ShoppingBag, 'Другое': CircleEllipsis, 'Перевод': ArrowRightLeft }
export function CategoryIcon({ category }: { category: Category | 'Перевод' }) {
  const Icon = icons[category]
  return <span className="category-icon" data-category={category}><Icon size={21}/></span>
}

export function Modal({ children, title, close, busy = false }: {
  children: ReactNode; title: string; close: () => void; busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog ref={ref} aria-labelledby="dialog-title"
    onClick={e => { if (e.target === ref.current && !busy) close() }}
    onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <div className="modal-inner">
      <div className="row modal-title"><h2 id="dialog-title">{title}</h2>
        <button type="button" className="icon" aria-label="Закрыть" disabled={busy} onClick={close}><X/></button>
      </div>
      {children}
    </div>
  </dialog>
}

export function InviteLink({ link, renew, busy }: { link: string; renew: () => void; busy: boolean }) {
  const [copied, setCopied] = useState('')
  const [manual, setManual] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(link)
      setManual(false)
    } catch {
      input.current?.select()
      setManual(true)
    }
  }
  return <div className="stack">
    <p>Отправьте ссылку друзьям. Любой, кто её получит, сможет вступить в группу и увидеть все операции.</p>
    <input ref={input} aria-label="Ссылка для приглашения" readOnly value={link} onClick={e => e.currentTarget.select()}/>
    <button className="primary" disabled={!link || busy} onClick={copy}>
      {copied === link && link ? <><Check/>Скопировано</> : <><Copy/>Скопировать ссылку</>}
    </button>
    {manual && <small>Скопируйте выделенную ссылку вручную.</small>}
    <small>Срок действия ссылки — 7 дней. Новая ссылка отменит предыдущую.</small>
    <button className="text" disabled={busy} onClick={renew}>Выпустить новую ссылку</button>
  </div>
}

export function ErrorText({ error }: { error: string }) {
  return error ? <p role="alert" className="error">{error}</p> : null
}
