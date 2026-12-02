import React from 'react';
import { useTranslation } from 'react-i18next';
import Modal from '../../common/Modal';
import HouseEditForm from './HouseEditForm';

/**
 * Editing a house without leaving the page it was opened from (the houses page, the house
 * details page). `houseId` null means closed. The house queries refetch on save through the
 * update mutation's tags, so whatever page is underneath shows the change.
 */
const HouseEditModal = ({ houseId, onClose }) => {
  const { t } = useTranslation();
  return (
    <Modal isOpen={houseId != null} onClose={onClose} title={t('edit_property')} subtitle={t('update_property_information')} size="lg">
      {houseId != null && <HouseEditForm houseId={houseId} onDone={onClose} />}
    </Modal>
  );
};

export default HouseEditModal;
