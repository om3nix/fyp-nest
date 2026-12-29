import { agentMessageTemplate, invitationTemplate } from './mail.templates';

const context = { appName: 'AgentVault', frontendUrl: 'https://app.example' };
const message = (body: string, agentName = 'Workflow') =>
  agentMessageTemplate(context, {
    subject: 'IT ticket created',
    body,
    agentName,
    onBehalfOf: 'Mehran',
    workspaceName: 'shellvoide',
  });

describe('mail templates', () => {
  it('shows known facts as a table and keeps the text body as written', () => {
    const body =
      'Your IT ticket was created. Title: Laptop not turning on. Ticket number: .';
    const mail = message(body);
    expect(mail.html).toContain('>Title</div>');
    expect(mail.html).toContain('>Laptop not turning on</div>');
    expect(mail.html).toContain('>Your IT ticket was created.</p>');
    expect(mail.html).not.toContain('>Ticket number<');
    expect(mail.text.startsWith(body)).toBe(true);
  });

  it('lays out bullets and bold', () => {
    const { html } = message('You get:\n- **20** annual days\n- 10 sick days\n\nThanks');
    expect(html).toContain('<strong>20</strong> annual days</li>');
    expect(html.match(/<li /g)).toHaveLength(2);
    expect(html).toContain('>Thanks</p>');
  });

  it('never lets a message become markup', () => {
    const attack = '<img src=x onerror=alert(1)>';
    const { html } = message(`Title: ${attack}\n- ${attack}\n**${attack}**`, attack);
    expect(html).not.toContain('<img');
  });

  it('escapes what an inviter typed', () => {
    const { html } = invitationTemplate(context, {
      inviterName: '<b>Eve</b>',
      organizationName: 'Acme',
      roleName: 'Member',
      acceptUrl: 'https://app.example/i?a=1&b="2"',
      expiresInDays: 7,
      message: '<script>x</script>',
    });
    expect(html).not.toMatch(/<script|<b>|b="2"/);
  });
});
