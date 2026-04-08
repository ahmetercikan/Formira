const nodemailer = require('nodemailer');


class XurrentEmailAdapter {
    constructor(tenantEnv = process.env) {
        this.transporter = nodemailer.createTransport({
            host: tenantEnv.SMTP_SERVER || 'smtp.gmail.com',
            port: tenantEnv.SMTP_PORT || 587,
            secure: tenantEnv.SMTP_PORT == 465, // true for 465, false for other ports
            auth: {
                user: tenantEnv.SMTP_USER,
                pass: tenantEnv.SMTP_PASS ? tenantEnv.SMTP_PASS.replace(/\"/g, '') : ''
            }
        });

        this.fromEmail = tenantEnv.MAIL_FROM || tenantEnv.SMTP_USER;
        this.fromName = tenantEnv.MAIL_FROM_NAME || 'Jira Integration';

        // The target 4me inbound email
        this.targetEmail = tenantEnv.XURRENT_INBOUND_EMAIL || '4me_qa@dgpayshelpdesk.com';
    }

    async testConnection() {
        try {
            await this.transporter.verify();
            console.log('SMTP connection successful. Ready to send emails to 4me.');
            return true;
        } catch (error) {
            console.error('SMTP connection failed:', error.message);
            return false;
        }
    }

    /**
     * Translates Jira issue to 4me Request via Email
     */
    async createIncident(recordData) {
        try {
            // Data mapping from unified format
            const issueKey = recordData.sourceId || 'JIRA-TEST';
            const summary = recordData.subject || 'No Title';
            const description = recordData.description || '';

            // Opet format: "Issue Title / JIRA-1234"
            const mailSubject = `${summary} / ${issueKey}`;

            let mailBody = `Jira'dan yeni bir talep geldi.\n\n`;
            mailBody += `Bilet: ${issueKey}\n`;
            mailBody += `Baslik: ${summary}\n\n`;
            mailBody += `Detay:\n${description}\n\n`;
            mailBody += `(Bu mail Jira-4me entegrasyonu tarafindan otomatik gonderilmistir)\n`;

            const mailOptions = {
                from: `"${this.fromName}" <${this.fromEmail}>`,
                to: this.targetEmail,
                subject: mailSubject,
                text: mailBody
            };

            console.log(`Sending email to 4me for issue ${issueKey}...`);
            const info = await this.transporter.sendMail(mailOptions);
            console.log(`Email sent to 4me. Message ID: ${info.messageId}`);

            return {
                id: `email_${issueKey}`,
                sourceID: issueKey,
                status: 'email_sent',
                messageId: info.messageId
            };
        } catch (error) {
            console.error('Error sending email to 4me:', error.message);
            throw error;
        }
    }

    async updateIncident(incidentId, updateData) {
        // If updating a specific 4me incident, use its ID in the subject. E.g. Request #123456
        try {
            const targetId = updateData.xurrentId || incidentId;
            const mailSubject = `RE: Update for Request #${targetId}`;
            let mailBody = updateData.note ? updateData.note : JSON.stringify(updateData);

            const mailOptions = {
                from: `"${this.fromName}" <${this.fromEmail}>`,
                to: this.targetEmail,
                subject: mailSubject,
                text: mailBody
            };

            const info = await this.transporter.sendMail(mailOptions);
            console.log(`Update email sent to 4me for ${targetId}. Message ID: ${info.messageId}`);
            return { id: targetId, status: 'updated' };
        } catch (error) {
            console.error('Error sending update email to 4me:', error.message);
            throw error;
        }
    }

    async addNote(incidentId, text) {
        return this.updateIncident(incidentId, { note: text });
    }
}

module.exports = XurrentEmailAdapter;
