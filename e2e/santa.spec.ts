import {expect, test} from '@playwright/test'
import {makeDrawnGroup, makeGroup, openName, section, signIn, trackErrors} from './helpers.ts'

test('while the names are still to be drawn, everyone is asked whether they have another lot to sort', async ({page, request}) => {
    const made = await makeGroup(request, ['Mum', 'Dad'])
    await page.goto(`/g/${made.group.id}`)
    await expect(page.getByText("Names haven't been drawn yet.", {exact: false})).toBeVisible()
    await expect(page.getByRole('heading', {name: 'While you wait…'})).toBeVisible()
    await expect(page.getByRole('link', {name: 'Start your own Secret Santa'})).toHaveAttribute('href', '/new')

    // ...the organiser too
    await signIn(page, made.group.id)
    await page.goto(`/g/${made.group.id}`)
    await expect(page.getByText("Names haven't been drawn yet.", {exact: false})).toBeVisible()
    await expect(page.getByRole('link', {name: 'Start your own Secret Santa'})).toBeVisible()
})

test('an organiser sets up a Secret Santa, and everyone opens their name', async ({page, browser}) => {
    const errors = trackErrors(page)

    // Start one
    await page.goto('/')
    await page.getByRole('link', {name: 'Start a Secret Santa'}).click()
    await page.getByLabel("What's it called?").fill('My Group')
    await page.getByLabel('Your name').fill('Mum')
    await page.getByLabel('Everyone else').fill('Dad\nBill\n')
    await page.getByLabel('Password', {exact: true}).fill('mince pies')
    await page.getByLabel('Password again').fill('mince pies')
    await page.getByRole('button', {name: 'Start it'}).click()
    await expect(page).toHaveURL(/\/g\/[0-9a-f-]{36}\/admin$/)
    const groupUrl = page.url().replace(/\/admin$/, '')
    const groupId = groupUrl.split('/').at(-1)!
    await expect(page.getByRole('textbox', {name: 'Link to send everyone'})).toHaveValue(groupUrl)

    // Another name, and a couple who shouldn't draw each other
    await section(page, 'Names in the hat')
    await page.getByLabel('Name to add').fill('Gran')
    await page.getByRole('button', {name: 'Add', exact: true}).first().click()
    await expect(page.locator('.people').getByText('Gran', {exact: true})).toBeVisible()
    await section(page, 'Rules')
    await page.getByLabel('First person').selectOption({label: 'Mum'})
    await page.getByLabel('Second person').selectOption({label: 'Dad'})
    await page.locator('.pair-form').getByRole('button', {name: 'Add'}).click()
    await expect(page.getByText('Mum & Dad')).toBeVisible()

    // Draw
    await section(page, 'Draws')
    await expect(page.getByLabel('Name', {exact: true})).toHaveValue(String(new Date().getFullYear()))
    await page.getByRole('button', {name: 'Draw names'}).click()
    await expect(page.getByText(/^Drawn /)).toBeVisible()
    await expect(page.getByText('0 of 4 people have opened theirs.')).toBeVisible()

    // Everyone opens theirs, each on their own phone
    const receivers = new Map<string, string>()
    for (const name of ['Mum', 'Dad', 'Bill', 'Gran']) {
        const opened = await openName(browser, groupId, name)
        receivers.set(name, opened.receiver)
        expect(opened.errors).toEqual([])
        // ...and is asked whether they've another lot to sort
        await expect(opened.page.getByRole('link', {name: 'Start your own Secret Santa'})).toHaveAttribute('href', '/new')
        // Coming back, it's still there, without choosing again
        await opened.page.reload()
        await expect(opened.page.locator('.slip-name')).toHaveText(opened.receiver)
        await opened.context.close()
    }
    expect([...receivers.values()].sort()).toEqual(['Bill', 'Dad', 'Gran', 'Mum'])
    for (const [giver, receiver] of receivers) expect(receiver).not.toBe(giver)
    expect(receivers.get('Mum')).not.toBe('Dad')
    expect(receivers.get('Dad')).not.toBe('Mum')

    // The organiser sees that everyone has looked, but not who has whom
    await page.reload()
    await expect(page.getByText('4 of 4 people have opened theirs.')).toBeVisible()
    await expect(page.getByText('Opened', {exact: true})).toHaveCount(4)
    expect(errors).toEqual([])
})

test('everyone can buy for more than one person', async ({page, browser, request}) => {
    const {group} = await makeGroup(request, ['Mum', 'Dad', 'Bill', 'Gran'])
    const errors = trackErrors(page)
    await signIn(page, group.id)
    await page.getByLabel('Each person buys for').selectOption({label: '2 people'})
    await page.getByRole('button', {name: 'Draw names'}).click()
    await expect(page.getByText("0 of 4 people have opened theirs. Everyone's buying for 2.")).toBeVisible()

    const bought = new Map<string, number>()
    for (const name of ['Mum', 'Dad', 'Bill', 'Gran']) {
        const opened = await openName(browser, group.id, name)
        const receivers = opened.receiver.split(' and ')
        expect(receivers).toHaveLength(2)
        expect(receivers).not.toContain(name)
        for (const receiver of receivers) bought.set(receiver, (bought.get(receiver) ?? 0) + 1)
        expect(opened.errors).toEqual([])
        await opened.context.close()
    }
    expect([...bought.values()]).toEqual([2, 2, 2, 2])
    expect(errors).toEqual([])
})

test("a name opened on one phone can't be opened on another, until the organiser resets it", async ({page, browser, request}) => {
    const {group} = await makeDrawnGroup(request, ['Mum', 'Dad', 'Sue'])
    const mum = await openName(browser, group.id, 'Mum')

    // Someone else's phone: Mum's name is taken
    const errors = trackErrors(page)
    await page.goto(`/g/${group.id}`)
    await expect(page.getByRole('option', {name: 'Mum (already opened)'})).toHaveJSProperty('disabled', true)

    // The organiser resets it, and now it opens here, the same name
    const organiser = await browser.newPage()
    await signIn(organiser, group.id)
    organiser.once('dialog', dialog => dialog.accept())
    await organiser.getByRole('button', {name: 'Reset Mum'}).click()
    await expect(organiser.getByText('0 of 3 people have opened theirs.')).toBeVisible()

    await page.reload()
    await page.getByLabel('Who are you?').selectOption({label: 'Mum'})
    await page.getByRole('button', {name: "Show me who I'm buying for"}).click()
    await page.getByRole('button', {name: 'Yes, show me'}).click()
    await expect(page.locator('.slip-name')).toHaveText(mum.receiver)
    // (with the reset, nobody else has opened theirs)
    await expect(page.getByText("Nobody else knows who they've got yet.")).toBeVisible()

    // …and Mum's first phone has lost it
    await mum.page.reload()
    await expect(mum.page.getByRole('option', {name: 'Mum (already opened)'})).toHaveJSProperty('disabled', true)
    expect([...errors, ...mum.errors]).toEqual([])
})

test("a device opens one name only, even the organiser's", async ({page, request}) => {
    const {group} = await makeDrawnGroup(request, ['Mum', 'Dad', 'Sue'])
    const errors = trackErrors(page)
    // Signed in as the organiser, in the same tab
    await signIn(page, group.id)
    await page.getByRole('link', {name: 'See the page everyone else sees'}).click()
    await page.getByLabel('Who are you?').selectOption({label: 'Mum'})
    await page.getByRole('button', {name: "Show me who I'm buying for"}).click()
    await expect(page.getByText("only this device will be able to see it, and it can't open anyone else's")).toBeVisible()
    await page.getByRole('button', {name: 'Yes, show me'}).click()
    await expect(page.locator('.slip-name')).toBeVisible()
    await expect(page.getByRole('button', {name: 'Choose another name'})).toHaveCount(0)
    expect(errors).toEqual([])
})

test('everyone sees the full draw results from the results date', async ({page, request}) => {
    const {group} = await makeDrawnGroup(request, ['Mum', 'Dad', 'Sue'], '2020-12-25T12:00:00Z')
    const errors = trackErrors(page)
    await page.goto(`/g/${group.id}`)
    const pairings = page.locator('.pairings li')
    await expect(pairings).toHaveCount(3)
    await expect(page.getByRole('heading', {name: 'Full draw results'})).toBeVisible()
    // It's over: no more opening names, until the group organiser starts the next draw
    await expect(page.getByRole('heading', {name: "That's 2026 done"})).toBeVisible()
    await expect(page.getByLabel('Who are you?')).toHaveCount(0)
    await expect(page.getByRole('link', {name: 'Start your own Secret Santa'})).toBeVisible()
    expect(errors).toEqual([])
})

test("says when the results will be shown, and doesn't show them before", async ({page, request}) => {
    const {group} = await makeDrawnGroup(request, ['Mum', 'Dad', 'Sue'], '2099-12-25T12:00:00Z')
    await page.goto(`/g/${group.id}`)
    // (said with the slip, once you've opened yours)
    await page.getByLabel('Who are you?').selectOption({label: 'Mum'})
    await page.getByRole('button', {name: "Show me who I'm buying for"}).click()
    await page.getByRole('button', {name: 'Yes, show me'}).click()
    await expect(page.getByText(/Everyone's pairings will be shown here from .*2099/)).toBeVisible()
    await expect(page.locator('.pairings')).toHaveCount(0)
})

test('says which rules are in the way when no draw fits them', async ({page, request}) => {
    const {group, idOf, admin} = await makeGroup(request, ['Mum', 'Dad', 'Sue'])
    await admin('PATCH', '', {rules: {exclusions: [[idOf('Mum'), idOf('Dad')]], avoidRecentDraws: 1, noSwaps: false, singleLoop: false}})
    await admin('POST', '/draws', {name: '2026', participantIds: group.people.map(p => p.id), resultsVisibleFrom: null})
    await signIn(page, group.id)
    await page.getByRole('button', {name: 'Draw names'}).click()
    await expect(page.getByRole('alert')).toHaveText('No draw fits these rules. It would work without the "Never draw each other" pairs.')
})

test("doesn't keep a new draw whose names can't be drawn, so the form can be changed", async ({page, request}) => {
    const {group, idOf, admin} = await makeGroup(request, ['Mum', 'Dad', 'Sue'])
    await admin('PATCH', '', {rules: {exclusions: [[idOf('Mum'), idOf('Dad')]], avoidRecentDraws: 1, noSwaps: false, singleLoop: false}})
    await signIn(page, group.id)
    await page.getByRole('button', {name: 'Draw names'}).click()
    await expect(page.getByRole('alert')).toHaveText('No draw fits these rules. It would work without the "Never draw each other" pairs.')
    await expect(page.getByRole('heading', {name: 'New draw'})).toBeVisible()
    await expect(page.locator('.draw-card')).toHaveCount(0)
})

test("turns away a wrong organiser password", async ({page, request}) => {
    const {group} = await makeGroup(request, ['Mum', 'Dad'])
    await page.goto(`/g/${group.id}/admin`)
    await page.getByLabel('Organiser password').fill('wrong guess')
    await page.getByRole('button', {name: 'Sign in'}).click()
    await expect(page.getByRole('alert')).toHaveText("That's not the password.")
})

test("says there's nothing at a link that doesn't lead anywhere", async ({page}) => {
    await page.goto('/g/00000000-0000-4000-8000-000000000000')
    await expect(page.getByRole('heading', {name: 'Nothing here'})).toBeVisible()
    await expect(page.getByText("There's no Secret Santa at this link.")).toBeVisible()
    await page.goto('/nowhere/at/all')
    await expect(page.getByRole('heading', {name: 'Nothing here'})).toBeVisible()
})

test("doesn't scroll sideways on a phone, even as the slip unfolds", async ({browser, request}) => {
    const {group} = await makeDrawnGroup(request, ['Mum', 'Dad', 'Sue'])
    const context = await browser.newContext({viewport: {width: 360, height: 740}})
    const page = await context.newPage()
    for (const path of ['/', '/new', `/g/${group.id}`, `/g/${group.id}/admin`]) {
        await page.goto(path)
        await expect(page.locator('main')).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(360)
    }
    await page.goto(`/g/${group.id}`)
    await page.getByLabel('Who are you?').selectOption({label: 'Sue'})
    await page.getByRole('button', {name: "Show me who I'm buying for"}).click()
    await page.getByRole('button', {name: 'Yes, show me'}).click()
    for (let i = 0; i < 5; i++) {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
        await page.waitForTimeout(200)
    }
    await context.close()
})

test('someone drops out after names are drawn, and only whoever had them gets someone else', async ({page, browser, request}) => {
    const people = ['Mum', 'Dad', 'Sue', 'Gran', 'Tom']
    const {group} = await makeDrawnGroup(request, people)
    const opened = new Map<string, Awaited<ReturnType<typeof openName>>>()
    for (const name of people) opened.set(name, await openName(browser, group.id, name))
    const giverOf = (name: string) => [...opened].find(([, o]) => o.receiver === name)![0]
    // (someone not swapping with whoever has them, so that one can simply
    // have who they had)
    const leaving = people.find(name => giverOf(name) !== opened.get(name)!.receiver)!
    const giver = giverOf(leaving)

    const errors = trackErrors(page)
    await signIn(page, group.id)
    page.once('dialog', dialog => dialog.accept())
    await page.getByRole('button', {name: `Take ${leaving} out of the 2026 draw`}).click()
    await expect(page.getByText(`${leaving}'s out. Ask everyone who's already opened theirs to look again`)).toBeVisible()
    await expect(page.getByText('4 of 4 people have opened theirs.')).toBeVisible()

    // Whoever had them, looking again, has who they had
    const theirs = opened.get(giver)!
    await theirs.page.reload()
    await expect(theirs.page.locator('.slip-name')).toHaveText(opened.get(leaving)!.receiver)
    await expect(theirs.page.getByText(/^Change of plan: someone dropped out/)).toBeVisible()
    // Anyone else, the same as before, and nothing said
    const other = people.find(name => name !== leaving && name !== giver)!
    await opened.get(other)!.page.reload()
    await expect(opened.get(other)!.page.locator('.slip-name')).toHaveText(opened.get(other)!.receiver)
    await expect(opened.get(other)!.page.getByText(/Change of plan/)).toHaveCount(0)

    for (const o of opened.values()) {
        expect(o.errors).toEqual([])
        await o.context.close()
    }
    expect(errors).toEqual([])
})

test('taking someone out of the hat offers to take them out of a draw that has been drawn too', async ({page, browser, request}) => {
    const {group} = await makeDrawnGroup(request, ['Mum', 'Dad', 'Sue', 'Gran', 'Tom'])
    const mum = await openName(browser, group.id, 'Mum')
    const errors = trackErrors(page)
    await signIn(page, group.id)
    const draw = page.locator('.draw-card')

    // Left in this year's: out of the hat, still in the draw
    await section(page, 'Names in the hat')
    await page.getByRole('button', {name: 'Take Gran out of the hat'}).click()
    const asking = page.getByRole('group', {name: 'Taking Gran out'})
    await expect(asking).toContainText('Gran is in the 2026 draw, and names have already been drawn.')
    await asking.getByRole('button', {name: 'Just going forward'}).click()
    await expect(asking).toHaveCount(0)
    await expect(page.getByText('Taken out (1)')).toBeVisible()
    await section(page, 'Draws')
    await expect(draw.locator('.person-name', {hasText: 'Gran'})).toBeVisible()

    // Cancelled: nothing happens
    await section(page, 'Names in the hat')
    await page.getByRole('button', {name: 'Take Tom out of the hat'}).click()
    await page.getByRole('group', {name: 'Taking Tom out'}).getByRole('button', {name: 'Cancel'}).click()
    await expect(page.getByText('Taken out (1)')).toBeVisible()

    // Out of the draw too
    await page.getByRole('button', {name: 'Take Tom out of the hat'}).click()
    await page.getByRole('group', {name: 'Taking Tom out'}).getByRole('button', {name: 'Remove from both'}).click()
    await expect(page.getByText('Taken out (2)')).toBeVisible()
    await section(page, 'Draws')
    await expect(draw.locator('.person-name', {hasText: 'Tom'})).toHaveCount(0)
    await expect(draw.getByText("Tom's out. Ask everyone who's already opened theirs to look again")).toBeVisible()
    await expect(draw.getByText('1 of 4 people have opened theirs.')).toBeVisible()

    expect(errors).toEqual([])
    expect(mum.errors).toEqual([])
    await mum.context.close()
})

test("everyone sees the draw's budget, day and message, and who had whom from the day after", async ({page, browser, request}) => {
    const made = await makeDrawnGroup(request, ['Mum', 'Dad', 'Bill'])
    const errors = trackErrors(page)
    await signIn(page, made.group.id)

    // The organiser sets them, after names are drawn
    const details = page.getByRole('form', {name: 'Details for 2026'})
    const whoHadWhom = details.getByLabel('Who had whom')
    // (nothing to show the results after till there's a day)
    await expect(whoHadWhom.locator('option[value="after"]')).toHaveJSProperty('disabled', true)
    await details.getByRole('button', {name: 'Christmas Eve'}).click()
    await expect(details.getByLabel('Presents on')).toHaveValue(`${new Date().getFullYear()}-12-24`)
    // (a day still to come, whenever this runs)
    await details.getByLabel('Presents on').fill('2099-12-24')
    await whoHadWhom.selectOption('after')
    await expect(details.getByText(/full draw results here from Friday,? (25 December|December 25),? 2099, the day after/)).toBeVisible()
    await details.getByLabel('Currency').selectOption('GBP')
    await details.getByLabel('Budget amount').fill('25')
    await details.getByLabel('Message for everyone').fill("At Gran's from 4.\nBring a hat.")
    await details.getByRole('button', {name: 'Save details'}).click()
    await expect(details.getByRole('button', {name: 'Save details'})).toHaveCount(0)
    await expect(whoHadWhom).toHaveValue('after')

    // Everyone sees them, before and after opening their name
    const other = await browser.newContext()
    const theirs = await other.newPage()
    await theirs.goto(`/g/${made.group.id}`)
    const notes = theirs.locator('.draw-notes')
    await expect(notes.getByRole('heading', {name: 'From Mum'})).toBeVisible()
    await expect(notes).toContainText(/Spend around £25 on the gift, and bring it on Thursday,? (24 December|December 24),? 2099\./)
    await expect(notes).toContainText("At Gran's from 4.")
    await other.close()
    const opened = await openName(browser, made.group.id, 'Mum')
    await expect(opened.page.locator('.draw-notes')).toContainText('Bring a hat.')
    await expect(opened.page.getByText(/pairings will be shown here from Friday,? (25 December|December 25),? 2099\./)).toBeVisible()
    await opened.context.close()

    // Moving the day moves when they're shown
    await details.getByLabel('Presents on').fill('2099-12-23')
    await details.getByRole('button', {name: 'Save details'}).click()
    await expect(details.getByRole('button', {name: 'Save details'})).toHaveCount(0)
    await expect(whoHadWhom).toHaveValue('after')
    await expect(details.getByText(/from Thursday,? (24 December|December 24),? 2099/)).toBeVisible()
    expect(errors).toEqual([])
})

test('the organiser copies a message to send with the link, with the budget and the day in it', async ({page, request, context}) => {
    const made = await makeDrawnGroup(request, ['Mum', 'Dad', 'Bill'])
    await made.admin('PATCH', `/draws/${made.drawId}`, {budget: {amount: 25, currency: 'GBP'}, giftDay: '2099-12-24'})
    const errors = trackErrors(page)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await signIn(page, made.group.id)
    // (as ad blockers' social lists would, hiding share buttons: they hide
    // .share-message, and plenty like it)
    await page.evaluate(() => {
        const blocker = new CSSStyleSheet()
        blocker.replaceSync('[class*="share"], [id*="share"] { display: none !important; }')
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, blocker]
    })

    await page.getByText('Or copy a message to send with it').click()
    const message = page.getByLabel('Message to send everyone')
    await expect(message).toHaveValue(/^Ho ho ho! Names have now been drawn for the Test Christmas Secret Santa 🎁\n/)
    await expect(message).toHaveValue(/\n\nSpend around £25 on the gift, and bring it on Thursday,? (24 December|December 24),? 2099\.\n/)
    await expect(message).toHaveValue(/pick your name to see who you're buying for\. Each can only be opened once, so no peeking\.\n/)
    await expect(message).toHaveValue(new RegExp(`/g/${made.group.id}$`))
    await message.fill(`${await message.inputValue()}\nSee you there!`)
    await page.getByRole('button', {name: 'Copy message'}).click()
    await expect(page.getByRole('button', {name: 'Copied'})).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/See you there!$/)
    // (the change kept, till they start again, saying so if the details
    // change after it)
    await page.reload()
    await page.getByText('Or copy a message to send with it').click()
    await expect(message).toHaveValue(/See you there!$/)
    await expect(page.getByText("The draw's details have changed")).toHaveCount(0)
    await made.admin('PATCH', `/draws/${made.drawId}`, {budget: {amount: 30, currency: 'GBP'}})
    await page.reload()
    await page.getByText('Or copy a message to send with it').click()
    await expect(message).toHaveValue(/Spend around £25[\s\S]*See you there!$/)
    await expect(page.getByText("The draw's details have changed since you last changed this.", {exact: false})).toBeVisible()
    await page.getByRole('button', {name: 'Start again'}).click()
    await expect(message).toHaveValue(/Spend around £30/)
    await expect(message).not.toHaveValue(/See you there!/)
    await expect(page.getByText("The draw's details have changed")).toHaveCount(0)
    expect(errors).toEqual([])
})

test('everyone is told who is organising, who stays in the hat until they hand it over', async ({page, request}) => {
    const {group} = await makeDrawnGroup(request, ['Mum', 'Dad', 'Sue'])
    const errors = trackErrors(page)

    // Everyone's told who to ask
    await page.goto(`/g/${group.id}`)
    await expect(page.getByText('ask Mum to reset it', {exact: false})).toBeVisible()

    // The organiser can't take themselves out of the hat…
    await signIn(page, group.id)
    await section(page, 'This Secret Santa')
    await expect(page.locator('.settings')).toContainText('OrganiserMum')
    await section(page, 'Names in the hat')
    await expect(page.getByRole('button', {name: 'Take Mum out of the hat'})).toHaveCount(0)
    await expect(page.getByRole('button', {name: 'Take Dad out of the hat'})).toBeVisible()

    // …until someone else takes over
    await section(page, 'This Secret Santa')
    await page.getByRole('button', {name: 'Change organiser'}).click()
    await page.getByLabel('Organiser', {exact: true}).selectOption({label: 'Dad'})
    await page.locator('.settings').getByRole('button', {name: 'Save'}).click()
    await expect(page.locator('.settings')).toContainText('OrganiserDad')
    await section(page, 'Names in the hat')
    await expect(page.getByRole('button', {name: 'Take Mum out of the hat'})).toBeVisible()
    // (still signed in, in this tab, they're told to do it themselves…)
    await page.goto(`/g/${group.id}`)
    await expect(page.getByText('reset it on the organiser page', {exact: false})).toBeVisible()
    // (…and everyone else, to ask Dad)
    await page.evaluate(() => sessionStorage.clear())
    await page.reload()
    await expect(page.getByText('ask Dad to reset it', {exact: false})).toBeVisible()
    expect(errors).toEqual([])
})
