import { fireEvent, render, screen } from '@testing-library/react'
import { AppVersion } from './AppVersion'

describe('AppVersion', () => {
  it('renders the injected app version', () => {
    render(<AppVersion />)
    expect(screen.getByText(/^Moni v\d+\.\d+\.\d+/)).toHaveTextContent(`Moni v${__APP_VERSION__}`)
  })

  it('does not throw when onSecretUnlock is omitted, even after many taps', () => {
    render(<AppVersion />)
    const version = screen.getByText(/^Moni v\d+\.\d+\.\d+/)
    for (let i = 0; i < 7; i++) fireEvent.click(version)
    expect(version).toBeInTheDocument()
  })

  it('calls onSecretUnlock exactly once after 7 rapid taps', () => {
    const onSecretUnlock = vi.fn()
    render(<AppVersion onSecretUnlock={onSecretUnlock} />)
    const version = screen.getByText(/^Moni v\d+\.\d+\.\d+/)
    for (let i = 0; i < 7; i++) fireEvent.click(version)
    expect(onSecretUnlock).toHaveBeenCalledTimes(1)
  })

  it('does not call onSecretUnlock before the 7th tap', () => {
    const onSecretUnlock = vi.fn()
    render(<AppVersion onSecretUnlock={onSecretUnlock} />)
    const version = screen.getByText(/^Moni v\d+\.\d+\.\d+/)
    for (let i = 0; i < 6; i++) fireEvent.click(version)
    expect(onSecretUnlock).not.toHaveBeenCalled()
  })

  it('resets the burst if taps are more than 2s apart', () => {
    vi.useFakeTimers()
    const onSecretUnlock = vi.fn()
    render(<AppVersion onSecretUnlock={onSecretUnlock} />)
    const version = screen.getByText(/^Moni v\d+\.\d+\.\d+/)
    for (let i = 0; i < 6; i++) fireEvent.click(version)
    vi.advanceTimersByTime(2001)
    fireEvent.click(version)
    expect(onSecretUnlock).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('requires a fresh 7-tap burst for a second unlock', () => {
    const onSecretUnlock = vi.fn()
    render(<AppVersion onSecretUnlock={onSecretUnlock} />)
    const version = screen.getByText(/^Moni v\d+\.\d+\.\d+/)
    for (let i = 0; i < 7; i++) fireEvent.click(version)
    expect(onSecretUnlock).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 6; i++) fireEvent.click(version)
    expect(onSecretUnlock).toHaveBeenCalledTimes(1)
    fireEvent.click(version)
    expect(onSecretUnlock).toHaveBeenCalledTimes(2)
  })
})
