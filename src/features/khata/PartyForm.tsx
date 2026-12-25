import { Trash2 } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { useKhata } from '../../app/session'
import { useParty, usePartyEntries } from '../../db/hooks'
import { clean, createParty, deleteParty, updateParty } from '../../db/repo'
import type { Party, PartyType } from '../../domain/types'
import { useI18n } from '../../i18n'
import type { DictKey } from '../../i18n/en'
import { isPlausiblePhone } from '../../platform/share'
import { ActionBar, Button, Confirm, errorProps, Field, Page, Segmented, TopBar, useGoBack } from '../../ui/kit'
import { useToast } from '../../ui/toast'

export function PartyForm() {
  const { partyId } = useParams()
  const party = useParty(partyId)
  const [params] = useSearchParams()

  if (partyId) {
    if (party === undefined) return null
    if (party === null) return <Navigate to="/" replace />
    return <PartyFormInner key={party.id} party={party} initialType={party.type} />
  }
  return <PartyFormInner party={null} initialType={params.get('type') === 'supplier' ? 'supplier' : 'customer'} />
}

function PartyFormInner({ party, initialType }: { party: Party | null; initialType: PartyType }) {
  const { t, num } = useI18n()
  const { db, shopId } = useKhata()
  const navigate = useNavigate()
  const goBack = useGoBack(party ? `/party/${party.id}` : '/')
  const toast = useToast()
  const entries = usePartyEntries(party?.id)
  const [type, setType] = useState<PartyType>(initialType)
  const [name, setName] = useState(party?.name ?? '')
  const [phone, setPhone] = useState(party?.phone ?? '')
  const [note, setNote] = useState(party?.note ?? '')
  const [errors, setErrors] = useState<{ name?: DictKey; phone?: DictKey }>({})
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const nameId = useId()
  const phoneId = useId()
  const noteId = useId()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const problems: typeof errors = {}
    if (clean(name, 80) === '') problems.name = 'errName'
    if (!isPlausiblePhone(phone)) problems.phone = 'errPhone'
    setErrors(problems)
    if (problems.name || problems.phone) return
    setBusy(true)
    try {
      if (party) {
        await updateParty(db, party, { name, phone, note })
        toast(t('saved'))
        goBack()
      } else {
        const created = await createParty(db, shopId, { type, name, phone, note })
        navigate(`/party/${created.id}`, { replace: true })
      }
    } catch {
      toast(t('errGeneric'), 'error')
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!party) return
    setBusy(true)
    try {
      await deleteParty(db, party)
      toast(t('deleted'))
      navigate(type === 'supplier' ? '/?type=supplier' : '/', { replace: true })
    } catch {
      toast(t('errGeneric'), 'error')
      setBusy(false)
    }
  }

  const title = party ? t('editParty') : t(type === 'customer' ? 'newCustomer' : 'newSupplier')

  return (
    <>
      <TopBar title={title} subtitle={party?.name} fallback={party ? `/party/${party.id}` : '/'} />
      <Page className="pb-28">
        <form id="party-form" onSubmit={submit} noValidate className="ledger-page animate-rise space-y-4 p-5">
          {!party && (
            <Segmented
              label={`${t('customer')} / ${t('supplier')}`}
              value={type}
              onChange={setType}
              options={[
                { value: 'customer', label: t('customer') },
                { value: 'supplier', label: t('supplier') },
              ]}
            />
          )}
          <Field label={t('name')} htmlFor={nameId} error={errors.name ? t(errors.name) : null}>
            <input
              id={nameId}
              className="field text-lg"
              autoFocus={!party}
              autoComplete="off"
              maxLength={80}
              placeholder={t('namePlaceholder')}
              value={name}
              onChange={(event) => setName(event.target.value)}
              {...errorProps(nameId, errors.name)}
            />
          </Field>
          <Field label={t('phone')} hint={t('optional')} htmlFor={phoneId} error={errors.phone ? t(errors.phone) : null}>
            <input
              id={phoneId}
              className="field"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              maxLength={20}
              placeholder={t('phonePlaceholder')}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              {...errorProps(phoneId, errors.phone)}
            />
          </Field>
          <Field label={t('note')} hint={t('optional')} htmlFor={noteId}>
            <textarea
              id={noteId}
              className="field min-h-24 resize-none"
              maxLength={500}
              placeholder={t('notePlaceholder')}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </form>

        {party && (
          <Button variant="danger" block className="mt-5" icon={<Trash2 className="size-5" aria-hidden />} onClick={() => setConfirming(true)}>
            {t('deleteParty')}
          </Button>
        )}
      </Page>

      <ActionBar>
        <Button type="submit" form="party-form" size="lg" block busy={busy}>
          {t('save')}
        </Button>
      </ActionBar>

      <Confirm
        open={confirming}
        danger
        busy={busy}
        title={t('deletePartyTitle', { name: party?.name ?? '' })}
        body={t('deletePartyBody', { count: num(entries?.length ?? 0) })}
        confirmLabel={t('delete')}
        onConfirm={remove}
        onClose={() => setConfirming(false)}
      />
    </>
  )
}
