import { ThemeToggle } from './components/ThemeToggle'

// Temporary shell for task 6. Replaced by the real layout in task 8.
export default function App() {
  return (
    <main style={{ padding: 'var(--space-6)', display: 'grid', gap: 'var(--space-5)', maxWidth: '48rem' }}>
      <ThemeToggle />
      <h1 style={{ fontSize: 'var(--step-5)' }}>
        Even light <span style={{ color: 'var(--accent)' }}>can’t</span> escape.
      </h1>
      <p style={{ color: 'var(--muted)' }}>An interactive guide to black holes. Coming together, chapter by chapter.</p>
    </main>
  )
}
