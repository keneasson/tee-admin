import { useState } from 'react'
import { YStack, XStack, Text, Card, Input, Button } from '@my/ui'
import { Choice } from '../speaker-invites/choice'
import { describeSpeakerFacts, type Honorific } from '../../utils/speaker-eligibility'
import { Pencil, Check, X } from '@tamagui/lucide-icons'

/**
 * Baptized first (docs/SPEAKER_INVITATIONS.md §9b): being a Brother or Sister
 * MEANS being baptized. Baptized Yes asks Brother / Sister; No asks Mr / Miss /
 * Mrs. Recorded facts, edited by the person themselves (profile) or on the
 * admin person form. Nothing recorded = nothing selected. Never inferred; the
 * server records who set it and when.
 */
export interface SpeakerFacts {
  gender: 'male' | 'female' | null
  baptized: boolean | null
  baptismDate: string | null
  honorific?: Honorific | null
}

export interface SpeakerFactsCardProps {
  facts: SpeakerFacts
  /** Returns an error message, or null when saved. */
  onSave: (facts: SpeakerFacts) => Promise<string | null>
  testID?: string
}

export { describeSpeakerFacts }

export function SpeakerFactsCard({ facts, onSave, testID = 'speaker-facts' }: SpeakerFactsCardProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<SpeakerFacts>(facts)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const start = () => {
    setDraft(facts)
    setError('')
    setEditing(true)
  }
  const dateOk = !draft.baptismDate || /^\d{4}-\d{2}-\d{2}$/.test(draft.baptismDate)
  const save = async () => {
    setSaving(true)
    setError('')
    const baptized = draft.baptized
    const honorific = baptized === false ? draft.honorific ?? null : null
    const message = await onSave({
      baptized,
      baptismDate: baptized === true && draft.baptismDate ? draft.baptismDate : null,
      honorific,
      gender: honorific ? (honorific === 'Mr' ? 'male' : 'female') : draft.gender,
    })
    setSaving(false)
    if (message) setError(message)
    else setEditing(false)
  }

  if (!editing) {
    return (
      <Card padding="$3" backgroundColor="$backgroundHover" testID={testID}>
        <XStack gap="$2" alignItems="center">
          <XStack width={34} justifyContent="flex-start">
            <Button size="$2" icon={Pencil} chromeless circular aria-label="Edit Brother/Sister and baptism" onPress={start} />
          </XStack>
          <Text fontSize="$3">{describeSpeakerFacts(facts)}</Text>
        </XStack>
      </Card>
    )
  }

  return (
    <Card padding="$3" backgroundColor="$backgroundHover" testID={`${testID}-edit`}>
      <YStack gap="$3">
        <Choice
          label="Baptized"
          value={draft.baptized === true ? 'yes' : draft.baptized === false ? 'no' : ''}
          // Baptism is one-way (owner, 2026-12-01): once recorded, "No" is not offered.
          options={
            facts.baptized === true
              ? [{ value: 'yes', label: 'Yes' }]
              : [
                  { value: 'yes', label: 'Yes' },
                  { value: 'no', label: 'No' },
                ]
          }
          onChange={(v) =>
            setDraft(
              v === 'yes'
                ? {
                    ...draft,
                    baptized: true,
                    honorific: null,
                    // A baptized Mr is a Brother; a Miss or Mrs, a Sister. No need to ask again.
                    gender: draft.honorific ? (draft.honorific === 'Mr' ? 'male' : 'female') : draft.gender,
                  }
                : { ...draft, baptized: false, baptismDate: null, gender: draft.honorific ? draft.gender : null }
            )
          }
          testID={`${testID}-baptized`}
        />
        {draft.baptized === true ? (
          <YStack gap="$1">
            <Text fontSize="$2" fontWeight="600">
              Baptism date (optional)
            </Text>
            <Input
              width={160}
              value={draft.baptismDate ?? ''}
              onChangeText={(t) => setDraft({ ...draft, baptismDate: t.trim() || null })}
              placeholder="YYYY-MM-DD"
              aria-label="Baptism date"
            />
          </YStack>
        ) : null}
        {draft.baptized === true ? (
          <Choice
            label="Brother / Sister"
            value={draft.gender ?? ''}
            options={[
              { value: 'male', label: 'Brother' },
              { value: 'female', label: 'Sister' },
            ]}
            onChange={(v) => setDraft({ ...draft, gender: v as 'male' | 'female', honorific: null })}
            testID={`${testID}-gender`}
          />
        ) : null}
        {draft.baptized === false ? (
          <Choice
            label="Title"
            value={draft.honorific ?? ''}
            options={[
              { value: 'Mr', label: 'Mr' },
              { value: 'Miss', label: 'Miss' },
              { value: 'Mrs', label: 'Mrs' },
            ]}
            onChange={(v) => {
              const h = v as Honorific
              setDraft({ ...draft, honorific: h, gender: h === 'Mr' ? 'male' : 'female' })
            }}
            testID={`${testID}-honorific`}
          />
        ) : null}
        {error ? (
          <Text fontSize="$2" color="$red10">
            {error}
          </Text>
        ) : null}
        {dateOk ? null : (
          <Text fontSize="$2" color="$red10">
            The baptism date must be YYYY-MM-DD.
          </Text>
        )}
        <XStack gap="$2" justifyContent="flex-end">
          <Button size="$2" icon={X} onPress={() => setEditing(false)} disabled={saving}>
            Cancel
          </Button>
          <Button size="$2" icon={Check} theme="blue" onPress={save} disabled={saving || !dateOk}>
            {saving ? 'Saving...' : 'Save'}
          </Button>
        </XStack>
      </YStack>
    </Card>
  )
}

