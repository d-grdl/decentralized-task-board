import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { BoardForm, Markdown } from './common'
import { defaultColor } from '../model/types'

it('edits board settings through labeled controls', async () => {
  const save = vi.fn()
  render(<BoardForm initial={{ title: '', description: '', color: defaultColor }} save={save} />)
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Board name'), 'Maintenance')
  await user.type(screen.getByLabelText('Description'), 'Weekly operations')
  await user.click(screen.getByRole('button', { name: 'Save board' }))
  expect(save).toHaveBeenCalledWith({
    title: 'Maintenance',
    description: 'Weekly operations',
    color: defaultColor,
  })
})

it('renders Markdown without introducing HTML, navigation, or remote images', async () => {
  await import('react-markdown')
  await act(async () => {
    render(
      <Markdown value="**Visible** <script>bad</script> ![tracker](https://invalid.test/a) [link](javascript:alert%281%29)" />,
    )
  })
  expect(screen.getByText('Visible', { selector: 'strong' })).toBeInTheDocument()
  expect(document.querySelector('.markdown script, .markdown img, .markdown a')).toBeNull()
})
