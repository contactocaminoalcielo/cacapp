import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROLE_CONFIG, esRolValido, filterNavGroups, getRoleConfig } from '../src/lib/roles.js'

test('Todos los roles menos TECNICO tienen Studio y solo Coordinación y Administración gestionan el taller', () => {
  const grupos = [{ items: [{ path: '/studio' }, { path: '/configuracion' }] }]
  for (const rol of Object.keys(ROLE_CONFIG)) {
    const config = getRoleConfig(rol)
    const gestion = ['COORDINADOR', 'ADMIN'].includes(rol)
    const conStudio = rol !== 'TECNICO'
    assert.equal(config.routes.has('/studio'), conStudio, rol)
    assert.equal(!!config.gestionaStudio, gestion, rol)
    assert.deepEqual(filterNavGroups(grupos, rol).flatMap(g => g.items.map(i => i.path)),
      gestion ? ['/studio', '/configuracion'] : conStudio ? ['/studio'] : [], rol)
  }
  for (const rol of ['TECNICO', 'MENSAJERO']) {
    const config = getRoleConfig(rol)
    assert.equal(config.isTecnico, true)
    assert.equal(config.redirectTo, '/tecnico')
  }
  assert.equal(getRoleConfig('COMERCIAL').redirectTo, '/crm')
  assert.equal(getRoleConfig('OPERARIO').redirectTo, '/tenjo')
  for (const rol of [null, '', 'EXTERNO', 'toString', '__proto__', ['ADMIN']]) {
    assert.equal(esRolValido(rol), false)
    assert.equal(getRoleConfig(rol).routes.has('/studio'), false)
    assert.deepEqual(filterNavGroups(grupos, rol), [])
  }
})
