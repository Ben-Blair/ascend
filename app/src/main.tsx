import { createRoot } from 'react-dom/client'
import './index.css'
import ClassicApp from './ClassicApp.tsx'
import Consult from './consult/Consult.tsx'

// The consultation is the product. ?classic (or ?study, used by the user-study protocol) opens the original
// live-camera, multi-person view.
const params = new URLSearchParams(location.search)
const classic = params.has('classic') || params.has('study')

createRoot(document.getElementById('root')!).render(classic ? <ClassicApp /> : <Consult />)
