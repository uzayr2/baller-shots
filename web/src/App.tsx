import { useState } from 'react'
import Capture, { type CaptureSource } from './screens/Capture.tsx'
import History from './screens/History.tsx'
import Home from './screens/Home.tsx'
import Summary from './screens/Summary.tsx'

type Route =
  | { name: 'home' }
  | { name: 'capture'; source: CaptureSource }
  | { name: 'summary'; id: string; video?: Blob; from: 'home' | 'history' }
  | { name: 'history' }

export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'home' })
  const home = () => setRoute({ name: 'home' })

  switch (route.name) {
    case 'home':
      return (
        <Home
          onLive={() => setRoute({ name: 'capture', source: { kind: 'live' } })}
          onFile={(file) => setRoute({ name: 'capture', source: { kind: 'file', file } })}
          onHistory={() => setRoute({ name: 'history' })}
          onOpen={(id) => setRoute({ name: 'summary', id, from: 'home' })}
        />
      )
    case 'capture':
      return (
        <Capture
          source={route.source}
          onCancel={home}
          onDone={(id, video) => setRoute({ name: 'summary', id, video, from: 'home' })}
        />
      )
    case 'summary':
      return (
        <Summary
          key={route.id}
          id={route.id}
          video={route.video}
          onBack={() => setRoute(route.from === 'history' ? { name: 'history' } : { name: 'home' })}
        />
      )
    case 'history':
      return <History onBack={home} onOpen={(id) => setRoute({ name: 'summary', id, from: 'history' })} />
  }
}
