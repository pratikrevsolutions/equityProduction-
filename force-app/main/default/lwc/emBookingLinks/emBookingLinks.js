import { LightningElement, api, wire } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import getBookingLinks from '@salesforce/apex/EM_BookingLinksController.getBookingLinks';

export default class EmBookingLinks extends NavigationMixin(LightningElement) {
    @api recordId;

    locations = [];
    recruiters = [];
    isLoading = true;
    hasError = false;

    @wire(getBookingLinks)
    wiredLinks({ data, error }) {
        this.isLoading = false;
        if (data) {
            this.hasError = false;
            this.locations = data.filter((link) => !link.recruiterName);
            this.recruiters = data
                .filter((link) => link.recruiterName)
                .map((link) => ({
                    ...link,
                    bookingWindowDisplay: link.bookingEndDate
                        ? `${link.bookingStartDate} - ${link.bookingEndDate}`
                        : `${link.bookingStartDate} - No end date`,
                    expiryDisplay: link.urlExpiryDate ? link.urlExpiryDate : 'Never'
                }));
        } else if (error) {
            this.hasError = true;
            this.locations = [];
            this.recruiters = [];
        }
    }

    get hasLocations() {
        return this.locations.length > 0;
    }

    get hasRecruiters() {
        return this.recruiters.length > 0;
    }

    handleCopy(event) {
        const url = event.currentTarget.dataset.url;
        if (!url) {
            return;
        }
        navigator.clipboard.writeText(url).then(
            () => {
                this.dispatchEvent(
                    new ShowToastEvent({
                        title: 'Link copied',
                        message: 'Booking link copied to clipboard.',
                        variant: 'success'
                    })
                );
            },
            () => {
                this.dispatchEvent(
                    new ShowToastEvent({
                        title: 'Copy failed',
                        message: 'Could not copy the link. Copy it manually instead.',
                        variant: 'error'
                    })
                );
            }
        );
    }

    handleBook(event) {
        const key = event.currentTarget.dataset.key;
        if (!key) {
            return;
        }
        let url = '/flow/EM_Self_Scheduling?invitationKey=' + encodeURIComponent(key);
        if (this.recordId) {
            url += '&parentRecordId=' + encodeURIComponent(this.recordId);
        }
        this[NavigationMixin.Navigate]({
            type: 'standard__webPage',
            attributes: {
                url: url
            }
        });
    }
}